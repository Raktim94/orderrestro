import { receiptTaxBreakdown } from './tax-breakdown';

describe('receiptTaxBreakdown', () => {
  it('returns no rows when no line has a positive rate', () => {
    expect(
      receiptTaxBreakdown([{ lineTotal: 100, taxRateSnapshot: 0 }], 0),
    ).toEqual([]);
    expect(receiptTaxBreakdown([], 10)).toEqual([]);
    expect(receiptTaxBreakdown(null, 10)).toEqual([]);
  });

  it('groups a single rate and reconciles tax to the order total', () => {
    // 100 gross at 10% inclusive -> raw tax 9.09; order tax stored as 9.09
    const rows = receiptTaxBreakdown(
      [{ lineTotal: 110, taxRateSnapshot: 10 }],
      10,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].ratePercent).toBe(10);
    expect(rows[0].gross).toBe(110);
    expect(rows[0].tax).toBe(10);
    expect(rows[0].net).toBe(100);
  });

  it('splits mixed rates and scales to the charged total after discount', () => {
    // Food 110 @10% and alcohol 118 @18% -> raw taxes 10 + 18 = 28.
    // A discount means the order only charged 20 tax.
    const rows = receiptTaxBreakdown(
      [
        { lineTotal: 110, taxRateSnapshot: 10 },
        { lineTotal: 118, taxRateSnapshot: 18 },
      ],
      20,
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.ratePercent)).toEqual([10, 18]);
    // Taxes sum exactly to the authoritative total.
    const taxSum = Math.round(rows.reduce((s, r) => s + r.tax, 0) * 100) / 100;
    expect(taxSum).toBe(20);
    // 20 of 28 tax charged means 20/28 of each rate was charged, so net + tax adds up to that.
    const charged = rows.reduce((s, r) => s + r.net + r.tax, 0);
    expect(charged).toBeCloseTo((228 * 20) / 28, 1);
    for (const r of rows)
      expect((r.tax / r.net) * 100).toBeCloseTo(r.ratePercent, 1);
    // Lower rate carries less tax than the higher rate after scaling.
    expect(rows[0].tax).toBeLessThan(rows[1].tax);
  });

  it('handles multiple lines at the same rate as one group', () => {
    const rows = receiptTaxBreakdown(
      [
        { lineTotal: 110, taxRateSnapshot: 5 },
        { lineTotal: 220, taxRateSnapshot: 5 },
      ],
      15.72,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].gross).toBe(330);
  });

  it('tolerates missing/null rate and zero totals', () => {
    const rows = receiptTaxBreakdown(
      [
        { lineTotal: 100, taxRateSnapshot: null },
        { lineTotal: 0, taxRateSnapshot: 18 },
        { lineTotal: 118, taxRateSnapshot: 18 },
      ],
      18,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].ratePercent).toBe(18);
  });
});
