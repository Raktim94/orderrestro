import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { normalisePhone, phoneKey } from '../common/phone';
import { OrdersService } from '../modules/orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { decryptSecret } from './secret-box';
import { fromUrbanPiper } from './urbanpiper';
import { getProvider, sourceOf } from './providers/registry';

/** Deliveries older (or newer) than this are refused, which bounds replays. */
const MAX_SKEW_SECONDS = 5 * 60;

const text = (max: number) => z.string().trim().max(max);

// The canonical payload. An aggregator (or a small mapping script in front of a
// platform's merchant webhook) sends this; nothing monetary is read from it -
// prices, tax and fees are recomputed from the live menu.
export const aggregatorEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('ping') }),
  z.object({
    event: z.literal('order.cancelled'),
    orderId: text(120).min(1),
    reason: text(300).optional(),
  }),
  z.object({
    event: z.literal('order.created'),
    orderId: text(120).min(1),
    branchId: text(60).optional(),
    type: z.enum(['DELIVERY', 'TAKEAWAY']).default('DELIVERY'),
    paymentMode: z.enum(['PREPAID', 'COD']).optional(),
    customer: z.object({
      name: text(120).min(1),
      phone: text(20).min(5),
      email: text(200).optional(),
      ref: text(120).optional(),
    }),
    delivery: z
      .object({ address: text(300).min(1), pincode: text(10).optional() })
      .optional(),
    notes: text(500).optional(),
    items: z
      .array(
        z
          .object({
            menuItemId: text(60).optional(),
            name: text(200).optional(),
            quantity: z.number().int().min(1).max(99),
            kitchenNote: text(200).optional(),
          })
          .refine((i) => i.menuItemId || i.name, {
            message: 'Each item needs menuItemId or name',
          }),
      )
      .min(1)
      .max(100),
  }),
]);
export type AggregatorEvent = z.infer<typeof aggregatorEventSchema>;

type InboundEvent = AggregatorEvent | ReturnType<typeof fromUrbanPiper>;
type CreatedEvent = Extract<InboundEvent, { event: 'order.created' }>;
interface InboundItem {
  menuItemId?: string;
  name?: string;
  quantity: number;
  kitchenNote?: string;
  /** Sizes and extras chosen on the platform (UrbanPiper only). */
  options?: { id?: string; name: string }[];
}

const sameSecret = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function signAggregatorBody(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
}

const SOURCE_LABELS: Record<string, string> = {
  doordash: 'DoorDash',
  ubereats: 'Uber Eats',
  grubhub: 'Grubhub',
  orderhub: 'Order hub',
};

@Injectable()
export class AggregatorOrdersService {
  private readonly logger = new Logger(AggregatorOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  private async log(
    connectionId: string,
    level: 'INFO' | 'WARN' | 'ERROR',
    event: string,
    message: string,
  ) {
    await this.prisma.integrationLog.create({
      data: { connectionId, level, event, message: message.slice(0, 500) },
    });
  }

  /** Verifies the signature, then handles one event. Every refusal is a plain 401. */
  async receive(
    restaurantId: string,
    providerKey: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: string,
  ) {
    const deny = () => new UnauthorizedException('Invalid webhook signature');
    const provider = getProvider(providerKey);
    if (!provider || !provider.capabilities.receiveOrders) throw deny();
    const conn = await this.prisma.integrationConnection.findUnique({
      where: { restaurantId_provider: { restaurantId, provider: providerKey } },
    });
    if (!conn || !conn.enabled || !conn.credentialsEnc) throw deny();

    let secret: string | undefined;
    try {
      secret = (
        JSON.parse(
          decryptSecret(conn.credentialsEnc, `${restaurantId}:${providerKey}`),
        ) as Record<string, string>
      ).webhookSecret;
    } catch {
      secret = undefined;
    }
    if (!secret) throw deny();

    const header = (n: string) => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    let refusal: string | undefined;
    if (provider.headerSecret) {
      if (!sameSecret(header('x-orderrestro-secret') ?? '', secret)) {
        refusal =
          'A delivery was refused: the X-OrderRestro-Secret header did not match the saved secret';
      }
    } else {
      const ts = header('x-orderrestro-timestamp') ?? '';
      const age = Math.abs(Date.now() / 1000 - Number(ts));
      if (
        !sameSecret(
          header('x-orderrestro-signature') ?? '',
          signAggregatorBody(secret, ts, rawBody),
        )
      ) {
        refusal =
          'A delivery was refused: signature did not match the saved secret';
      } else if (!Number.isFinite(age) || age > MAX_SKEW_SECONDS) {
        refusal =
          'A delivery was refused: timestamp outside the 5 minute window';
      }
    }
    if (refusal) {
      await this.log(conn.id, 'WARN', 'webhook_rejected', refusal);
      throw deny();
    }

    let parsed: InboundEvent;
    try {
      const body: unknown = JSON.parse(rawBody);
      parsed = provider.headerSecret
        ? fromUrbanPiper(body)
        : aggregatorEventSchema.parse(body);
    } catch (e) {
      const msg =
        e instanceof z.ZodError
          ? e.issues
              .slice(0, 3)
              .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
              .join('; ')
          : 'Body is not valid JSON';
      await this.log(conn.id, 'WARN', 'webhook_invalid', msg);
      throw new BadRequestException(`Invalid payload - ${msg}`);
    }

    const markGood = (event: string, message: string) =>
      this.prisma.integrationConnection
        .update({
          where: { id: conn.id },
          data: {
            status: 'CONNECTED',
            lastSyncAt: new Date(),
            lastSuccessAt: new Date(),
            lastError: null,
          },
        })
        .then(() => this.log(conn.id, 'INFO', event, message));

    if (parsed.event === 'ping') {
      await markGood('webhook_ping', 'Test event received');
      return { ok: true };
    }
    const source = sourceOf(provider);
    if (parsed.event === 'order.cancelled') {
      return this.cancel(conn.id, restaurantId, source, parsed, markGood);
    }
    try {
      const res = await this.createOrder(restaurantId, source, parsed);
      await markGood(
        'order_received',
        `${provider.name} order ${parsed.orderId} -> #${res.orderNumber}${res.duplicate ? ' (repeat delivery, ignored)' : ''}`,
      );
      // UrbanPiper stores this as the POS reference for the order.
      return provider.headerSecret
        ? { ...res, order_ref_id: res.orderId }
        : res;
    } catch (e) {
      const msg = (e as Error).message;
      await this.prisma.integrationConnection.update({
        where: { id: conn.id },
        data: { lastSyncAt: new Date(), lastError: msg.slice(0, 500) },
      });
      await this.log(
        conn.id,
        'ERROR',
        'order_failed',
        `Order ${parsed.orderId}: ${msg}`,
      );
      throw e;
    }
  }

  private async cancel(
    connectionId: string,
    restaurantId: string,
    source: string,
    ev: Extract<AggregatorEvent, { event: 'order.cancelled' }>,
    markGood: (event: string, message: string) => Promise<unknown>,
  ) {
    const order = await this.prisma.order.findFirst({
      where: {
        externalSource: source,
        externalOrderId: ev.orderId,
        branch: { restaurantId },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === 'OPEN' && order.acceptance === 'PENDING') {
      const userId = await this.staffFor(order.branchId);
      await this.orders.rejectOrder(
        order.branchId,
        order.id,
        userId,
        ev.reason || 'Cancelled by the platform',
      );
      await markGood('order_cancelled', `Order ${ev.orderId} cancelled`);
      return { ok: true, cancelled: true };
    }
    // Already accepted or in the kitchen: a person must decide, not a webhook.
    await this.log(
      connectionId,
      'WARN',
      'cancel_needs_attention',
      `Platform cancelled ${ev.orderId} but #${order.orderNumber} is already accepted - cancel it manually if needed`,
    );
    return { ok: true, cancelled: false, needsAttention: true };
  }

  private async staffFor(branchId: string): Promise<string> {
    const id = (
      await this.prisma.userBranch.findFirst({
        where: { branchId },
        orderBy: { userId: 'asc' },
      })
    )?.userId;
    if (!id) throw new NotFoundException('This location has no staff');
    return id;
  }

  private async createOrder(
    restaurantId: string,
    source: string,
    ev: CreatedEvent,
  ) {
    const branches = await this.prisma.branch.findMany({
      where: { restaurantId },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    });
    let branchId: string;
    const asked = 'branchId' in ev ? ev.branchId : undefined;
    // UrbanPiper names the store by the merchant's own reference.
    const storeRef = 'storeRef' in ev ? ev.storeRef : undefined;
    const byRef = branches.find((b) => b.id === storeRef);
    if (asked) {
      if (!branches.some((b) => b.id === asked)) {
        throw new UnprocessableEntityException('Unknown branchId');
      }
      branchId = asked;
    } else if (byRef) {
      branchId = byRef.id;
    } else if (branches.length === 1) {
      branchId = branches[0].id;
    } else {
      throw new UnprocessableEntityException(
        `Which branch is this order for? Set branchId (UrbanPiper: the store's merchant reference ID) to one of: ${branches.map((b) => `${b.id} (${b.name})`).join(', ')}`,
      );
    }

    const existing = await this.prisma.order.findFirst({
      where: {
        branchId,
        externalSource: source,
        externalOrderId: ev.orderId,
      },
      select: { id: true, orderNumber: true },
    });
    if (existing) {
      return { ok: true, duplicate: true, ...this.ref(existing) };
    }

    // Match every line to the live menu; one miss refuses the whole order so
    // the platform sees a failure instead of the kitchen silently losing a dish.
    const menu = await this.prisma.menuItem.findMany({
      where: { branchId },
      select: {
        id: true,
        name: true,
        modifierGroups: {
          select: {
            modifierGroup: {
              select: {
                modifiers: {
                  where: { isActive: true },
                  select: { id: true, name: true },
                },
              },
            },
          },
        },
      },
    });
    const byId = new Map(menu.map((m) => [m.id, m.id]));
    const byName = new Map(
      menu.map((m) => [m.name.trim().toLowerCase(), m.id]),
    );
    const unmatched: string[] = [];
    const items: InboundItem[] = ev.items;
    const lines = items.flatMap((i) => {
      const id =
        (i.menuItemId && byId.get(i.menuItemId)) ||
        (i.name && byName.get(i.name.trim().toLowerCase()));
      if (!id) {
        unmatched.push(i.name ?? i.menuItemId ?? '?');
        return [];
      }
      const choices =
        menu
          .find((m) => m.id === id)
          ?.modifierGroups.flatMap((g) => g.modifierGroup.modifiers) ?? [];
      // A size or extra that cannot be matched would be billed and cooked
      // wrong, so it refuses the order like an unknown dish does.
      const modifierIds = (i.options ?? []).flatMap((o) => {
        const found =
          choices.find((c) => c.id === o.id) ??
          choices.find(
            (c) => c.name.trim().toLowerCase() === o.name.toLowerCase(),
          );
        if (!found) unmatched.push(`${i.name}: ${o.name}`);
        return found ? [found.id] : [];
      });
      return [
        {
          menuItemId: id,
          quantity: i.quantity,
          modifierIds,
          kitchenNote: i.kitchenNote,
        },
      ];
    });
    if (unmatched.length) {
      throw new UnprocessableEntityException(
        `Items not found on the menu: ${[...new Set(unmatched)].join(', ')}`,
      );
    }
    if (ev.type === 'DELIVERY' && !ev.delivery) {
      throw new UnprocessableEntityException(
        'delivery.address is required for delivery orders',
      );
    }

    const rawPhone = ev.customer.phone;
    const phone = normalisePhone(rawPhone);
    // Canonical-or-raw so rows saved before canonical storage still match.
    const found = await this.prisma.customer.findFirst({
      where: {
        branchId,
        phone: phone === rawPhone ? phone : { in: [phone, rawPhone] },
      },
    });
    const customer =
      found ??
      (await this.prisma.customer.create({
        data: {
          branchId,
          name: ev.customer.name,
          phone,
          phoneKey: phoneKey(phone),
          email: ev.customer.email,
        },
      }));
    const createdById = await this.staffFor(branchId);
    const label =
      SOURCE_LABELS[source] ?? source.charAt(0).toUpperCase() + source.slice(1);
    const pay =
      ev.paymentMode === 'PREPAID'
        ? ' - PAID online'
        : ev.paymentMode === 'COD'
          ? ' - COLLECT cash on delivery'
          : '';
    const ref = 'label' in ev ? ev.label : `${label} #${ev.orderId}`;
    const notes = `[${ref}${pay}] ${ev.notes ?? ''}`.trim().slice(0, 500);

    for (let attempt = 1; ; attempt++) {
      try {
        const created = await this.orders.createOrder(
          branchId,
          createdById,
          {
            type: ev.type,
            customerId: customer.id,
            guestName: ev.customer.name,
            notes,
            delivery:
              ev.type === 'DELIVERY' && ev.delivery
                ? {
                    address: ev.delivery.address,
                    pincode: ev.delivery.pincode,
                    phone,
                  }
                : undefined,
            items: lines,
          },
          {
            channel: 'ONLINE',
            requireAcceptance: true,
            externalSource: source,
            externalOrderId: ev.orderId,
            externalCustomerRef:
              'ref' in ev.customer ? ev.customer.ref : undefined,
          },
        );
        return { ok: true, duplicate: false, ...this.ref(created) };
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          // The same platform order raced in twice, or two orders raced for a number.
          const dup = await this.prisma.order.findFirst({
            where: {
              branchId,
              externalSource: source,
              externalOrderId: ev.orderId,
            },
            select: { id: true, orderNumber: true },
          });
          if (dup) return { ok: true, duplicate: true, ...this.ref(dup) };
          if (attempt < 3) continue;
        }
        throw err;
      }
    }
  }

  private ref(o: { id: string; orderNumber: number | string }) {
    return { orderId: o.id, orderNumber: o.orderNumber };
  }
}
