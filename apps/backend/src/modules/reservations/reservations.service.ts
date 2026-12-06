import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import type {
  CreateReservationDto,
  ReservationStatusDto,
} from '@nodedr-restaurant/types';
import { EmailService } from '../email/email.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { WebhooksService } from '../webhooks/webhooks.service';

export interface CreateReservationOptions {
  // True only for the public "website" booking path (integrations.service's
  // createReservation, called with an `reservations:write` API key). Staff
  // creating a reservation from the dashboard are never capped — they can
  // always merge tables or make a judgment call the online flow can't.
  fromWebsite?: boolean;
}

// A reservation only moves forward. Terminal states (COMPLETED, CANCELLED, NO_SHOW) are final, so a stale tab or a
// replayed request can never reopen a booking and flip the floor view.
const TRANSITIONS: Record<ReservationStatusDto, ReservationStatusDto[]> = {
  RESERVED: ['CONFIRMED', 'ARRIVED', 'CANCELLED', 'NO_SHOW'],
  CONFIRMED: ['ARRIVED', 'CANCELLED', 'NO_SHOW'],
  ARRIVED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};
// Bookings that still hold their table.
const ACTIVE: ReservationStatusDto[] = ['RESERVED', 'CONFIRMED', 'ARRIVED'];

@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly webhooks: WebhooksService,
    private readonly email: EmailService,
  ) {}

  list(branchId: string, date?: string) {
    const where: Record<string, unknown> = { branchId };
    if (date) {
      const start = new Date(date);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      where.reservedAt = { gte: start, lt: end };
    }
    return this.prisma.reservation.findMany({
      where,
      include: { table: { select: { id: true, number: true, name: true } } },
      orderBy: { reservedAt: 'asc' },
    });
  }

  /**
   * Best-effort guest email (confirmation on create, reminder from the
   * sweep). Only sent when the operator has configured SMTP
   * (EmailService.isConfigured) and the reservation carries an email
   * address; a missing address or unconfigured mailer is a normal skip,
   * never an error, and a send failure is logged but never fails the
   * booking or the staff reminder. Returns whether a send went through.
   */
  private async emailGuest(
    reservation: {
      id: string;
      branchId: string;
      email: string | null;
      customerName: string;
      guestCount: number;
      reservedAt: Date;
      publicToken?: string | null;
    },
    kind: 'confirmed' | 'reminder',
  ): Promise<boolean> {
    if (!reservation.email || !this.email.isConfigured()) return false;
    try {
      const branch = await this.prisma.branch.findUnique({
        where: { id: reservation.branchId },
        select: {
          name: true,
          phone: true,
          reservationEmailsEnabled: true,
          reservationRemindersEnabled: true,
          restaurant: { select: { timezone: true } },
        },
      });
      if (!branch) return false;
      // Branch toggles (#200): emails off silences both kinds; reminders
      // off silences reminder emails (the sweep also skips the branch).
      if (!branch.reservationEmailsEnabled) return false;
      if (kind === 'reminder' && !branch.reservationRemindersEnabled) {
        return false;
      }
      // Manage/cancel link: backfill a token for reservations created
      // before the column existed, then include it when a public base
      // URL is configured (same env the payment redirects use).
      let token = reservation.publicToken ?? null;
      if (!token) {
        token = randomUUID();
        await this.prisma.reservation
          .update({
            where: { id: reservation.id },
            data: { publicToken: token },
          })
          .catch(() => {});
      }
      const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/$/, '');
      const manageLine = base
        ? `To change or cancel, use this link or call us: ${base}/reservations/cancel/${token}`
        : kind === 'confirmed'
          ? 'To change or cancel, just reply to this email or call us.'
          : 'We look forward to seeing you. To change or cancel, just reply to this email or call us.';
      const when = new Date(reservation.reservedAt).toLocaleString('en-GB', {
        timeZone: branch.restaurant.timezone,
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const head =
        kind === 'confirmed'
          ? `Thank you — your reservation at ${branch.name} is confirmed.`
          : `This is a reminder of your reservation at ${branch.name}.`;
      await this.email.send({
        to: reservation.email,
        subject:
          kind === 'confirmed'
            ? `Reservation confirmed — ${branch.name}`
            : `Reminder — your reservation at ${branch.name}`,
        text: [
          head,
          '',
          `Name: ${reservation.customerName}`,
          `Party: ${reservation.guestCount} guest(s)`,
          `When: ${when}`,
          ...(branch.phone ? [`Branch phone: ${branch.phone}`] : []),
          '',
          manageLine,
        ].join('\n'),
      });
      return true;
    } catch (err) {
      this.logger.warn(
        `Failed to send ${kind} email for reservation ${reservation.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  async create(
    branchId: string,
    dto: CreateReservationDto,
    options: CreateReservationOptions = {},
  ) {
    // A client-supplied tableId from another branch/restaurant must never
    // be trusted directly — without this check, this write would flip a
    // foreign tenant's real table to RESERVED on their own live floor view.
    if (dto.tableId) {
      const table = await this.prisma.table.findFirst({
        where: { id: dto.tableId, floor: { branchId } },
        select: { id: true },
      });
      if (!table) {
        throw new BadRequestException('Table is invalid for this branch');
      }
    }

    if (options.fromWebsite) {
      await this.assertWithinOnlineBookingCapacity(branchId, dto.guestCount);
    }

    // Website bookings are "online"; with auto-confirm on they skip the
    // manual Accept step and go straight to CONFIRMED.
    const autoConfirm = options.fromWebsite
      ? (
          await this.prisma.branch.findUnique({
            where: { id: branchId },
            select: { autoConfirmReservations: true },
          })
        )?.autoConfirmReservations
      : false;

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.tableId) {
        // Serialise bookings for one table: without the row lock two simultaneous requests both see it free.
        await tx.$queryRaw`SELECT id FROM "tables" WHERE id = ${dto.tableId} FOR UPDATE`;
        await this.assertTableFree(
          tx,
          dto.tableId,
          dto.reservedAt,
          dto.durationMinutes,
        );
      }
      const reservation = await tx.reservation.create({
        data: {
          ...dto,
          branchId,
          // Unguessable token for the guest manage/cancel link (#200).
          publicToken: randomUUID(),
          ...(options.fromWebsite ? { channel: 'ONLINE' as const } : {}),
          ...(autoConfirm ? { status: 'CONFIRMED' as const } : {}),
        },
      });
      // Holding a table for a reservation marks it RESERVED on the floor
      // view immediately, not just when the guest physically arrives.
      if (reservation.tableId) {
        await tx.table.update({
          where: { id: reservation.tableId },
          data: { status: 'RESERVED', statusSince: new Date() },
        });
      }
      return reservation;
    });

    this.realtime.emitToBranch(branchId, 'reservation.created', {
      id: created.id,
    });
    if (created.tableId) {
      this.realtime.emitToBranch(branchId, 'table.updated', {
        id: created.tableId,
      });
    }

    // Best-effort, same pattern as OrdersService.checkout()'s "order.new"
    // notify: the reservation has already committed by this point, so a
    // notification failure must never surface as a failed booking. Targeted
    // by permission (reservations.manage), not a hardcoded role, so any
    // custom front-of-house role holding it gets the alert.
    try {
      await this.notifications.notifyByPermission(
        branchId,
        'reservations.manage',
        {
          type: 'reservation.new',
          title: options.fromWebsite
            ? 'New online reservation'
            : 'New reservation',
          body: `${created.customerName} — party of ${created.guestCount}, ${new Date(
            created.reservedAt,
          ).toLocaleString()}`,
          entity: 'Reservation',
          entityId: created.id,
        },
      );
    } catch (err) {
      this.logger.warn(
        `Failed to send reservation.new notification for reservation ${created.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    void this.webhooks.emitForBranch(branchId, 'reservation.created', {
      reservationId: created.id,
      customerName: created.customerName,
      phone: created.phone,
      guestCount: created.guestCount,
      reservedAt: created.reservedAt,
      channel: created.channel,
    });

    // Guest confirmation email, when SMTP is configured and the booking
    // carries an email address. Best-effort like the staff notify above:
    // emailGuest never throws, so a mail failure can never fail a booking
    // that has already committed.
    await this.emailGuest(created, 'confirmed');

    return created;
  }

  // Online (website/API) bookings are capped at what roughly 2 tables can
  // seat — a large party still gets in touch with the restaurant directly
  // rather than the site silently accepting a booking no single pair of
  // tables can actually hold. Computed from the branch's own configured
  // table capacities (largest two), not a hardcoded guest count, since
  // table sizes vary per restaurant. If the branch has no tables configured
  // yet, there's nothing to compare against — fail open rather than block
  // every online booking because the floor plan isn't set up.
  private async assertWithinOnlineBookingCapacity(
    branchId: string,
    guestCount: number,
  ) {
    const tables = await this.prisma.table.findMany({
      where: { floor: { branchId } },
      select: { capacity: true },
      orderBy: { capacity: 'desc' },
      take: 2,
    });
    if (tables.length === 0) return;

    const maxOnlineGuests = tables.reduce((sum, t) => sum + t.capacity, 0);
    if (guestCount > maxOnlineGuests) {
      throw new BadRequestException(
        `Online booking is limited to ${maxOnlineGuests} guests (about 2 tables). For a larger party, please call the restaurant directly to reserve.`,
      );
    }
  }

  /** 409 when another active booking on this table overlaps [at, at + minutes). */
  private async assertTableFree(
    tx: Prisma.TransactionClient,
    tableId: string,
    at: Date,
    minutes: number,
    exceptId?: string,
  ) {
    const start = new Date(at).getTime();
    const end = start + minutes * 60_000;
    // Bookings are at most a day or so long; fetch a generous window and compare exact overlap in code.
    const near = await tx.reservation.findMany({
      where: {
        tableId,
        status: { in: ACTIVE },
        ...(exceptId ? { id: { not: exceptId } } : {}),
        reservedAt: {
          gte: new Date(start - 24 * 3_600_000),
          lt: new Date(end),
        },
      },
      select: { reservedAt: true, durationMinutes: true },
    });
    const clash = near.some((r) => {
      const rs = r.reservedAt.getTime();
      return rs < end && rs + r.durationMinutes * 60_000 > start;
    });
    if (clash) {
      throw new ConflictException(
        'That table is already booked for an overlapping time. Choose another table or time.',
      );
    }
  }

  /**
   * The floor status of a table, worked out from what is actually true (a live order, a seated booking, a held
   * booking) rather than from whichever status change happened last. CLEANING / OUT_OF_SERVICE are staff decisions
   * and are never overridden here.
   */
  private async syncTableStatus(tx: Prisma.TransactionClient, tableId: string) {
    const table = await tx.table.findUnique({
      where: { id: tableId },
      select: { status: true },
    });
    if (
      !table ||
      table.status === 'CLEANING' ||
      table.status === 'OUT_OF_SERVICE'
    )
      return;
    const liveOrder = await tx.order.findFirst({
      where: { tableId, status: 'OPEN' },
      select: { id: true },
    });
    const seated = liveOrder
      ? null
      : await tx.reservation.findFirst({
          where: { tableId, status: 'ARRIVED' },
          select: { id: true },
        });
    const held =
      liveOrder || seated
        ? null
        : await tx.reservation.findFirst({
            where: { tableId, status: { in: ['RESERVED', 'CONFIRMED'] } },
            select: { id: true },
          });
    const next =
      liveOrder || seated ? 'OCCUPIED' : held ? 'RESERVED' : 'AVAILABLE';
    if (next !== table.status) {
      await tx.table.update({
        where: { id: tableId },
        data: { status: next, statusSince: new Date() },
      });
    }
  }

  async updateStatus(
    branchId: string,
    id: string,
    status: ReservationStatusDto,
  ) {
    const reservation = await this.prisma.reservation.findFirst({
      where: { id, branchId },
    });
    if (!reservation) throw new NotFoundException('Reservation not found');

    // Re-sending the status it already has (a double tap, a retry) changes nothing.
    if (reservation.status === status) return reservation;
    if (!TRANSITIONS[reservation.status].includes(status)) {
      throw new BadRequestException(
        `A ${reservation.status.toLowerCase().replace('_', ' ')} reservation cannot be changed to ${status.toLowerCase().replace('_', ' ')}.`,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.reservation.update({
        where: { id },
        data: { status },
      });
      if (result.tableId) await this.syncTableStatus(tx, result.tableId);
      return result;
    });

    this.realtime.emitToBranch(branchId, 'reservation.updated', {
      id: updated.id,
      status,
    });
    if (updated.tableId) {
      this.realtime.emitToBranch(branchId, 'table.updated', {
        id: updated.tableId,
      });
    }
    return updated;
  }

  /**
   * Remind staff about reservations starting within each branch's lead
   * time that no reminder has been sent for yet. Runs on a cron (all branches) and can
   * be triggered manually for one branch via POST /v1/reservations/reminders/send.
   *
   * Each due reservation is claimed atomically (updateMany on
   * reminderSentAt: null) before notifying, so concurrent ticks or a manual
   * trigger racing the cron can never notify twice for the same booking.
   * If the notification itself fails the claim is released, so the next tick
   * retries instead of the reminder being silently lost.
   */
  async sendReminderReminders(branchId?: string) {
    const now = new Date();
    // Per-branch reminder settings (#200): disabled branches are skipped
    // entirely, and each branch's lead time bounds its own window. The
    // query window spans the widest enabled lead; the per-reservation
    // filter below narrows it to that reservation's branch.
    const branches = await this.prisma.branch.findMany({
      where: branchId ? { id: branchId } : {},
      select: {
        id: true,
        reservationRemindersEnabled: true,
        reservationReminderLeadHours: true,
      },
    });
    const settingsByBranch = new Map(branches.map((b) => [b.id, b]));
    const maxLeadHours = branches.reduce(
      (max, b) =>
        b.reservationRemindersEnabled
          ? Math.max(max, b.reservationReminderLeadHours)
          : max,
      0,
    );
    if (maxLeadHours <= 0) return { sent: 0, reservationIds: [] };
    const windowEnd = new Date(now.getTime() + maxLeadHours * 60 * 60 * 1000);
    const due = await this.prisma.reservation.findMany({
      where: {
        ...(branchId ? { branchId } : {}),
        status: { in: ['RESERVED', 'CONFIRMED'] },
        reservedAt: { gte: now, lt: windowEnd },
        reminderSentAt: null,
      },
      orderBy: { reservedAt: 'asc' },
    });
    const eligible = due.filter((r) => {
      const s = settingsByBranch.get(r.branchId);
      if (!s?.reservationRemindersEnabled) return false;
      return (
        r.reservedAt.getTime() <
        now.getTime() + s.reservationReminderLeadHours * 60 * 60 * 1000
      );
    });

    let sent = 0;
    const reservationIds: string[] = [];
    for (const reservation of eligible) {
      const claimed = await this.prisma.reservation.updateMany({
        where: { id: reservation.id, reminderSentAt: null },
        data: { reminderSentAt: new Date() },
      });
      if (claimed.count === 0) continue;

      try {
        await this.notifications.notifyByPermission(
          reservation.branchId,
          'reservations.manage',
          {
            type: 'reservation.reminder',
            title: 'Upcoming reservation reminder',
            body: `${reservation.customerName} — party of ${reservation.guestCount}, ${new Date(
              reservation.reservedAt,
            ).toLocaleString()}`,
            entity: 'Reservation',
            entityId: reservation.id,
          },
        );
      } catch (err) {
        await this.prisma.reservation
          .update({
            where: { id: reservation.id },
            data: { reminderSentAt: null },
          })
          .catch(() => {});
        this.logger.warn(
          `Failed to send reminder for reservation ${reservation.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }

      this.realtime.emitToBranch(reservation.branchId, 'reservation.reminder', {
        id: reservation.id,
      });

      // Guest reminder email after the staff notify (which claims the
      // reminder): if the staff notify failed above we already retried
      // later without having emailed the guest, so the guest never gets
      // duplicates. An email failure here is logged by emailGuest and
      // does not release the claim — staff were still reminded, and a
      // duplicate guest email on the next sweep would be worse than a
      // missed one.
      await this.emailGuest(reservation, 'reminder');

      sent += 1;
      reservationIds.push(reservation.id);
    }
    return { sent, reservationIds };
  }

  /** Every 15 minutes: remind staff about reservations starting within their branch's lead time. */
  @Cron('0 */15 * * * *')
  async sendReminderRemindersCron() {
    try {
      const { sent } = await this.sendReminderReminders();
      if (sent > 0) {
        this.logger.log(`Sent ${sent} reservation reminder(s)`);
      }
    } catch (err) {
      this.logger.error(
        `Reservation reminder sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
