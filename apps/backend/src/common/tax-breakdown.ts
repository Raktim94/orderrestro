// Receipt tax breakdown by rate. Receipt line items carry a tax-inclusive
// `lineTotal` and the rate that applied (`taxRateSnapshot`). The order's
// stored `taxAmount` is authoritative after discounts, so the per-rate tax
// computed from raw line totals is scaled proportionally to reconcile with
// it. Pure and dependency-free so the HTML and ESC/POS renderers share it and
// it can be unit tested.

import { round2 } from './money';

export interface ReceiptTaxLineInput {
  lineTotal: number;
  taxRateSnapshot: number | null | undefined;
}

export interface ReceiptTaxRateRow {
  /** Tax rate percent, e.g. 5 or 18. */
  ratePercent: number;
  /** Tax-inclusive amount charged at this rate, after discounts. */
  gross: number;
  /** Net (pre-tax) amount for this rate. */
  net: number;
  /** Tax amount for this rate, reconciled to the order total tax. */
  tax: number;
}

/**
 * Group receipt lines by tax rate and split net/tax per rate.
 *
 * Returns an empty array when no line carries a positive rate (the caller
 * then keeps the legacy single tax line). The returned rows' `tax` values
 * sum exactly to `totalTax` (within a cent), with rounding drift applied to
 * the highest-rate row.
 */
export function receiptTaxBreakdown(
  items: ReceiptTaxLineInput[] | null | undefined,
  totalTax: number,
): ReceiptTaxRateRow[] {
  if (!items || items.length === 0) return [];

  const grossByRate = new Map<number, number>();
  for (const item of items) {
    const rate = Number(item?.taxRateSnapshot) || 0;
    if (rate <= 0) continue;
    const gross = Number(item?.lineTotal) || 0;
    if (gross <= 0) continue;
    grossByRate.set(rate, (grossByRate.get(rate) ?? 0) + gross);
  }
  if (grossByRate.size === 0) return [];

  // Tax per rate before discounts: tax = gross * r / (100+r), rounded per line
  // exactly as pricing.ts does, so an undiscounted bill scales by exactly 1.
  const rawTaxByRate = new Map<number, number>();
  let rawTotal = 0;
  for (const item of items) {
    const rate = Number(item?.taxRateSnapshot) || 0;
    const gross = Number(item?.lineTotal) || 0;
    if (rate <= 0 || gross <= 0) continue;
    const rawTax = round2(gross - gross / (1 + rate / 100));
    rawTaxByRate.set(rate, (rawTaxByRate.get(rate) ?? 0) + rawTax);
    rawTotal += rawTax;
  }

  const targetTax = round2(Number(totalTax) || 0);
  // Discounts reduce tax pro-rata; scale raw per-rate tax to the charged total.
  const scale = rawTotal > 0 ? targetTax / rawTotal : 0;

  const rows: ReceiptTaxRateRow[] = [...grossByRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, gross]) => {
      // A discount lowers what was charged at every rate, not only its tax.
      const grossR = round2(gross * scale);
      const tax = round2((rawTaxByRate.get(rate) ?? 0) * scale);
      return {
        ratePercent: rate,
        gross: grossR,
        tax,
        net: round2(grossR - tax),
      };
    });

  // Reconcile cent-level rounding drift so the rows sum to the stored total.
  const taxSum = round2(rows.reduce((sum, r) => sum + r.tax, 0));
  const drift = round2(targetTax - taxSum);
  if (rows.length > 0 && Math.abs(drift) >= 0.01) {
    const last = rows[rows.length - 1];
    last.tax = round2(last.tax + drift);
    last.net = round2(last.gross - last.tax);
  }

  return rows;
}
