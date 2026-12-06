/* eslint-disable @typescript-eslint/no-unsafe-assignment -- hand-built prisma/notifications fakes and jest asymmetric matchers */
import { ReservationsService } from './reservations.service';

function buildService(overrides: {
  due?: unknown[];
  claimCount?: number;
  notifyError?: Error;
}) {
  const reservation = {
    id: 'res-1',
    branchId: 'branch-1',
    customerName: 'Ada Lovelace',
    guestCount: 4,
    reservedAt: new Date(Date.now() + 3 * 60 * 60 * 1000),
    status: 'CONFIRMED',
    reminderSentAt: null,
  };
  const prisma = {
    reservation: {
      findMany: jest.fn().mockResolvedValue(overrides.due ?? [reservation]),
      updateMany: jest
        .fn()
        .mockResolvedValue({ count: overrides.claimCount ?? 1 }),
      update: jest.fn().mockResolvedValue(reservation),
    },
  };
  const notifications = {
    notifyByPermission: overrides.notifyError
      ? jest.fn().mockRejectedValue(overrides.notifyError)
      : jest.fn().mockResolvedValue(undefined),
  };
  const realtime = { emitToBranch: jest.fn() };
  const webhooks = { emitForBranch: jest.fn() };
  const service = new ReservationsService(
    prisma as never,
    realtime as never,
    notifications as never,
    webhooks as never,
  );
  return { service, prisma, notifications, realtime, reservation };
}

describe('ReservationsService.sendReminderReminders', () => {
  it('reminds staff about due reservations and claims them first', async () => {
    const { service, prisma, notifications, realtime, reservation } =
      buildService({});

    const result = await service.sendReminderReminders();

    expect(prisma.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['RESERVED', 'CONFIRMED'] },
          reminderSentAt: null,
          reservedAt: expect.objectContaining({
            gte: expect.any(Date),
            lt: expect.any(Date),
          }),
        }),
      }),
    );
    expect(prisma.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: 'res-1', reminderSentAt: null },
      data: { reminderSentAt: expect.any(Date) },
    });
    expect(notifications.notifyByPermission).toHaveBeenCalledWith(
      'branch-1',
      'reservations.manage',
      expect.objectContaining({
        type: 'reservation.reminder',
        entityId: reservation.id,
      }),
    );
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      'branch-1',
      'reservation.reminder',
      { id: 'res-1' },
    );
    expect(result).toEqual({ sent: 1, reservationIds: ['res-1'] });
  });

  it('scopes the sweep to one branch when branchId is given', async () => {
    const { service, prisma } = buildService({ due: [] });

    const result = await service.sendReminderReminders('branch-9');

    expect(prisma.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ branchId: 'branch-9' }),
      }),
    );
    expect(result).toEqual({ sent: 0, reservationIds: [] });
  });

  it('does not notify when the claim was already taken', async () => {
    const { service, notifications, realtime } = buildService({
      claimCount: 0,
    });

    const result = await service.sendReminderReminders();

    expect(notifications.notifyByPermission).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: 0, reservationIds: [] });
  });

  it('releases the claim when notifying fails so the next sweep retries', async () => {
    const { service, prisma, realtime } = buildService({
      notifyError: new Error('smtp down'),
    });

    const result = await service.sendReminderReminders();

    expect(prisma.reservation.update).toHaveBeenCalledWith({
      where: { id: 'res-1' },
      data: { reminderSentAt: null },
    });
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: 0, reservationIds: [] });
  });
});
