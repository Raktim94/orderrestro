"use client";

import { Receipt, ReceiptText } from "lucide-react";
import { use } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useQuery } from "@tanstack/react-query";
import { copyText } from "@/lib/copy";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { formatCurrency } from "@/lib/format";
import { buildUpiUri } from "@/lib/upi";
import { toast } from "@/lib/toast";

interface PublicBillResponse {
  restaurantName: string;
  currency: string;
  timezone: string;
  branch: { name: string; address: string | null; phone: string | null };
  order: {
    orderNumber: string;
    type: string;
    createdAt: string;
    table: { label: string } | null;
    customer: { name: string } | null;
    subtotal: number;
    discountAmount: number;
    taxAmount: number;
    tipAmount: number;
    deliveryAddress?: string | null;
    deliveryPincode?: string | null;
    serviceChargeAmount?: number;
    loyaltyDiscountAmount: number;
    totalAmount: number;
    isProvisional: boolean;
    amountPaid: number;
    balanceDue: number;
    items: {
      nameSnapshot: string;
      quantity: number;
      unitPriceSnapshot: number;
      lineTotal: number;
      taxRateSnapshot?: number;
      modifiers: { nameSnapshot: string; priceAdjSnapshot: number }[];
      comboComponents?: { nameSnapshot: string; quantity: number }[];
    }[];
    payments: { method: string; amount: number }[];
  };
  upi: { vpa: string; payeeName: string } | null;
  /** Any country's scan-to-pay link (Pix, SEPA, QRIS, UPI), built by the server. */
  qr?: { uri: string; label: string; amountText: string; payee: string | null } | null;
}

// Per-rate tax breakdown for the guest bill. Groups line items by their
// tax rate and reconciles per-rate tax to the order's stored total.
function BillTaxRows({
  items,
  taxAmount,
  money,
  t,
}: {
  items: { lineTotal: number; taxRateSnapshot?: number }[];
  taxAmount: number;
  money: (n: number) => string;
  t: (k: string) => string;
}) {
  const byRate = new Map<number, number>();
  for (const it of items) {
    const rate = Number(it.taxRateSnapshot) || 0;
    if (rate <= 0) continue;
    byRate.set(rate, (byRate.get(rate) ?? 0) + Number(it.lineTotal || 0));
  }
  if (byRate.size <= 1) {
    return <Row label={t("Tax")} value={money(taxAmount)} />;
  }
  // Per line and rounded, as the server prices it, so an undiscounted bill scales by exactly 1.
  const raw = new Map<number, number>();
  let rawTotal = 0;
  for (const it of items) {
    const rate = Number(it.taxRateSnapshot) || 0;
    if (rate <= 0) continue;
    const gross = Number(it.lineTotal || 0);
    const tax = Math.round((gross - gross / (1 + rate / 100)) * 100) / 100;
    raw.set(rate, (raw.get(rate) ?? 0) + tax);
    rawTotal += tax;
  }
  const scale = rawTotal > 0 ? taxAmount / rawTotal : 0;
  const rows = [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, gross]) => {
      const tax = Math.round((raw.get(rate)! * scale) * 100) / 100;
      // A discount lowers what was charged at every rate, not only its tax.
      const net = Math.round((gross * scale - tax) * 100) / 100;
      return { rate, tax, net };
    });
  return (
    <>
      {rows.map((r) => (
        <div key={r.rate} className="contents">
          <Row label={`${t("Net")} @ ${r.rate}%`} value={money(r.net)} />
          <Row label={`${t("Tax")} @ ${r.rate}%`} value={money(r.tax)} />
        </div>
      ))}
    </>
  );
}

// Guest-facing page behind the bill QR. No login: the signed token in the URL
// is the only credential and resolves to one order (see PublicBillService).
export default function PublicBillPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { locale, t } = useI18n();
  const localeTag = LOCALE_TAGS[locale];

  const { data, isLoading, error } = useQuery({
    queryKey: ["public-bill", token],
    queryFn: () => api.get<PublicBillResponse>(`/public/bill/${encodeURIComponent(token)}`),
    retry: false,
  });

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 bg-background px-6 text-center">
        <ReceiptText className="h-10 w-10 text-muted-foreground" />
        <p className="text-lg font-medium text-foreground">{t("This bill link is not available")}</p>
        <p className="text-sm text-muted-foreground">
          {error instanceof ApiError
            ? error.message
            : t("Ask the restaurant staff to share the bill again.")}
        </p>
      </div>
    );
  }

  const order = data?.order;
  const money = (amount: number) => formatCurrency(amount, data?.currency, localeTag);
  const upiUri =
    data?.qr && order && order.balanceDue > 0
      ? data.qr.uri
      : data?.upi && order && order.balanceDue > 0
      ? buildUpiUri({
          currency: data.currency,
          vpa: data.upi.vpa,
          name: data.upi.payeeName,
          amount: order.balanceDue,
          note: `Order ${order.orderNumber}`,
        })
      : null;

  return (
    <div className="min-h-screen bg-background pb-10 print:bg-white">
      <header className="border-b border-border px-5 py-6 text-center print:border-none">
        {isLoading ? (
          <Skeleton className="mx-auto h-7 w-40" />
        ) : (
          <>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {data?.restaurantName}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {data?.branch.name}
              {data?.branch.address ? ` · ${data.branch.address}` : ""}
            </p>
          </>
        )}
      </header>

      <main className="mx-auto max-w-lg px-5 py-6">
        {isLoading || !order ? (
          <div className="flex flex-col gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between rounded-2xl border border-border p-4">
              <div>
                <p className="text-sm font-medium text-foreground">{t("Order #{number}", { number: order.orderNumber })}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(order.createdAt).toLocaleString(localeTag, { timeZone: data?.timezone })}
                  {order.table ? ` · ${order.table.label}` : ""}
                </p>
              </div>
              <span
                className={
                  order.isProvisional
                    ? "rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground"
                    : "rounded-full bg-success/10 px-3 py-1 text-xs font-medium text-success"
                }
              >
                {order.isProvisional ? t("Payment pending") : t("Paid")}
              </span>
            </div>

            <div className="rounded-2xl border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2 text-left">{t("Item")}</th>
                    <th className="px-4 py-2 text-right">{t("Qty")}</th>
                    <th className="px-4 py-2 text-right">{t("Amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item, i) => (
                    <tr key={i} className="border-b border-border last:border-none">
                      <td className="px-4 py-2 text-foreground">
                        {item.nameSnapshot}
                        {item.modifiers.map((m, j) => (
                          <div key={j} className="text-xs text-muted-foreground">
                            + {m.nameSnapshot}
                          </div>
                        ))}
                        {(item.comboComponents ?? []).map((c, j) => (
                          <div key={`c-${j}`} className="text-xs text-muted-foreground">
                            {c.quantity * item.quantity}x {c.nameSnapshot}
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                        {item.quantity}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-foreground">
                        {money(item.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-1.5 rounded-2xl border border-border p-4 text-sm">
              <Row label={t("Subtotal")} value={money(order.subtotal)} />
              {order.discountAmount > 0 && (
                <Row label={t("Discount")} value={`- ${money(order.discountAmount)}`} />
              )}
              {order.loyaltyDiscountAmount > 0 && (
                <Row
                  label={t("Loyalty")}
                  value={`- ${money(order.loyaltyDiscountAmount)}`}
                />
              )}
              {order.taxAmount > 0 && (
                <BillTaxRows items={order.items} taxAmount={order.taxAmount} money={money} t={t} />
              )}
              {order.tipAmount > 0 && (
                <Row label={t("Tip")} value={money(order.tipAmount)} />
              )}
              {order.deliveryAddress && (
                <Row
                  label={t("Delivery address")}
                  value={[order.deliveryAddress, order.deliveryPincode].filter(Boolean).join(" · ")}
                />
              )}
              {(order.serviceChargeAmount ?? 0) > 0 && (
                <Row label={t("Service charge")} value={money(order.serviceChargeAmount ?? 0)} />
              )}
              <div className="my-1 border-t border-border" />
              <Row
                label={order.isProvisional ? t("Total due") : t("Grand total")}
                value={money(order.totalAmount)}
                strong
              />
              {order.amountPaid > 0 && (
                <>
                  <Row label={t("Paid")} value={money(order.amountPaid)} />
                  <Row
                    label={t("Balance due")}
                    value={money(order.balanceDue)}
                    strong
                  />
                </>
              )}
            </div>

            {upiUri && upiUri.startsWith("upi:") && (
              <a
                href={upiUri}
                className="flex items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground print:hidden"
              >
                <Receipt className="h-4 w-4" />
                {t("Pay {amount} via {label}", { amount: money(order.balanceDue), label: data?.qr?.label ?? "UPI" })}
              </a>
            )}
            {upiUri && !upiUri.startsWith("upi:") && (
              // Pix, SEPA and QRIS are not tappable links: show the code, and for Pix the copy-and-paste text.
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-white p-4 print:hidden">
                <QRCodeSVG value={upiUri} size={176} level="M" marginSize={1} />
                <p className="text-xs font-medium text-[#17251d]">
                  {t("Scan with your {app} app", { app: data?.qr?.label ?? "" })} · {money(order.balanceDue)}
                </p>
                {data?.qr?.label === "Pix" && (
                  <Button variant="outline" size="sm" onClick={() => { void copyText(upiUri).catch(() => toast.error(t("Could not copy"))); }}>
                    {t("Copy Pix code")}
                  </Button>
                )}
              </div>
            )}

            <Button variant="outline" className="h-11 print:hidden" onClick={() => window.print()}>
              {t("Print / Save as PDF")}
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={
        strong
          ? "flex items-center justify-between text-base font-semibold text-foreground"
          : "flex items-center justify-between text-muted-foreground"
      }
    >
      <span>{label}</span>
      <span className="tabular-nums text-foreground">{value}</span>
    </div>
  );
}
