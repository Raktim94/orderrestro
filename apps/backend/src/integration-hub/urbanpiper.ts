import { z } from 'zod';

/**
 * UrbanPiper's order relay and order status webhooks, as published at
 * api-docs.urbanpiper.com (downstream). UrbanPiper does not sign calls; it sends
 * the static headers configured on the webhook, so the secret travels as
 * `X-OrderRestro-Secret`. Only the fields used here are read, and nothing
 * monetary: prices come from the live menu.
 */
const id = z.union([z.string(), z.number()]).transform(String);
const loose = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim().slice(0, max));

const relaySchema = z.object({
  customer: z.object({
    name: loose(120),
    phone: loose(20),
    email: loose(200),
    address: z
      .object({
        line_1: loose(150),
        line_2: loose(150),
        landmark: loose(100),
        sub_locality: loose(100),
        city: loose(60),
        pin: z.union([z.string(), z.number()]).nullish(),
      })
      .nullish(),
  }),
  order: z.object({
    details: z.object({
      id,
      channel: loose(40),
      order_type: loose(20),
      instructions: loose(300),
      ext_platforms: z.array(z.object({ id: id.nullish() })).nullish(),
    }),
    store: z.object({ merchant_ref_id: loose(60) }).nullish(),
    payment: z.array(z.object({ option: loose(40) })).nullish(),
    items: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(200),
          merchant_id: id.nullish(),
          quantity: z.coerce.number().int().min(1).max(99),
          instructions: loose(200),
          options_to_add: z
            .array(
              z.object({
                title: z.string().trim().min(1).max(200),
                merchant_id: id.nullish(),
              }),
            )
            .nullish(),
        }),
      )
      .min(1)
      .max(100),
  }),
});

const statusSchema = z.object({
  new_state: z.string(),
  order_id: id,
  message: loose(300),
});

export function fromUrbanPiper(body: unknown) {
  const b = (body ?? {}) as {
    order?: { details?: unknown };
    new_state?: string;
  };
  if (b.order?.details) {
    const { customer: c, order: o } = relaySchema.parse(body);
    const d = o.details;
    const a = c.address;
    const address = [
      a?.line_1,
      a?.line_2,
      a?.landmark,
      a?.sub_locality,
      a?.city,
    ]
      .filter(Boolean)
      .join(', ')
      .slice(0, 300);
    const channel = d.channel
      ? d.channel.charAt(0).toUpperCase() + d.channel.slice(1)
      : 'UrbanPiper';
    const platformId = d.ext_platforms?.[0]?.id ?? d.id;
    return {
      event: 'order.created' as const,
      orderId: d.id,
      storeRef: o.store?.merchant_ref_id || undefined,
      label: `${channel} #${platformId}`,
      type:
        d.order_type === 'pickup'
          ? ('TAKEAWAY' as const)
          : ('DELIVERY' as const),
      paymentMode: o.payment?.some((p) => p.option.toLowerCase() === 'cash')
        ? ('COD' as const)
        : ('PREPAID' as const),
      customer: {
        name: c.name || `${channel} customer`,
        // Platforms may withhold the number. A per-order placeholder keeps
        // unrelated customers from being merged into one record.
        phone:
          c.phone.length >= 5 ? c.phone : d.id.padStart(10, '0').slice(-20),
        email: c.email || undefined,
      },
      delivery: {
        address: address || `Delivered by ${channel}`,
        pincode: a?.pin ? String(a.pin).slice(0, 10) : undefined,
      },
      notes: d.instructions || undefined,
      items: o.items.map((i) => ({
        menuItemId: i.merchant_id ?? undefined,
        name: i.title,
        quantity: i.quantity,
        kitchenNote: i.instructions || undefined,
        options: (i.options_to_add ?? []).map((x) => ({
          id: x.merchant_id ?? undefined,
          name: x.title,
        })),
      })),
    };
  }
  if (b.new_state !== undefined) {
    const s = statusSchema.parse(body);
    if (s.new_state === 'Cancelled') {
      return {
        event: 'order.cancelled' as const,
        orderId: s.order_id,
        reason: s.message || undefined,
      };
    }
  }
  // Any other authenticated event only proves the connection works.
  return { event: 'ping' as const };
}
