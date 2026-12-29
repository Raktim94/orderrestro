import {
  gstinChecksumOk,
  parseAmount,
  parseDate,
  parseInvoiceText,
} from './invoice-text';

const SAMPLE = `Fresh Farms Traders Pvt Ltd
GSTIN: 27AAPFU0939F1ZV
TAX INVOICE
Invoice No: FF/2026/0457
Invoice Date: 03/11/2026
Due Date: 18-11-2026
Paneer 10 kg   4,200.00
CGST @2.5%  105.00
SGST @2.5%  105.00
Grand Total: ₹ 1,24,410.50`;

describe('parseDate', () => {
  it.each([
    ['03/11/2026', '2026-11-03'],
    ['3-11-26', '2026-11-03'],
    ['2026-11-03', '2026-11-03'],
    ['3 Nov 2026', '2026-11-03'],
    ['3rd November, 2026', '2026-11-03'],
    ['Nov 3, 2026', '2026-11-03'],
  ])('%s', (i, o) => expect(parseDate(i)).toBe(o));
  it('rejects impossible dates', () => {
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('hello')).toBeNull();
  });
  it('follows MDY date order for US invoices and DMY otherwise', () => {
    expect(parseDate('04/03/2026', 'MDY')).toBe('2026-04-03');
    expect(parseDate('04/03/2026', 'DMY')).toBe('2026-03-04');
    expect(parseDate('04/03/2026')).toBe('2026-03-04');
    expect(parseDate('2026-04-03', 'MDY')).toBe('2026-04-03');
  });
});

describe('parseAmount', () => {
  it('handles lakh grouping, symbols and decimals', () => {
    expect(parseAmount('₹ 1,24,410.50')).toBe(124410.5);
    expect(parseAmount('Rs.250/-')).toBe(250);
  });
  it('never treats a two-digit comma decimal as thousands', () => {
    expect(parseAmount('12,50')).toBe(12.5);
    expect(parseAmount('12,50', ',')).toBe(12.5);
    expect(parseAmount('12,5')).toBe(12.5);
  });
  it('handles US, EU and Gulf amount formats', () => {
    expect(parseAmount('€ 1.234,56')).toBe(1234.56);
    expect(parseAmount('€ 1.234,56', ',')).toBe(1234.56);
    expect(parseAmount('1.234.567,89', ',')).toBe(1234567.89);
    expect(parseAmount('1 234,56 €', ',')).toBe(1234.56);
    expect(parseAmount('1.234', ',')).toBe(1234);
    expect(parseAmount('$1,234.56')).toBe(1234.56);
    expect(parseAmount('AED 500.00')).toBe(500);
    expect(parseAmount('SAR 1,250.75')).toBe(1250.75);
  });
  it('rejects junk and non-positive', () => {
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('1.234')).toBeNull();
    expect(parseAmount('1,234', ',')).toBeNull();
  });
});

describe('gstinChecksumOk', () => {
  it('accepts a valid GSTIN and rejects a corrupted one', () => {
    expect(gstinChecksumOk('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinChecksumOk('27AAPFU0939F1ZX')).toBe(false);
    expect(gstinChecksumOk('short')).toBe(false);
  });
});

describe('parseInvoiceText', () => {
  it.each(['Subtotal', 'SUB-TOTAL', 'Sub Total', 'Subtotal Amount'])(
    'requests a total for review when the invoice only gives a %s',
    (label) => {
      const r = parseInvoiceText(
        `Central Foods\nInvoice No: CF-100\nDate: 26/11/2026\n${label}: INR 1,000\nCGST: 90\nSGST: 90`,
      );
      expect(r.totalAmount).toBeNull();
      expect(r.taxAmount).toBe(180);
      expect(r.requiresReview).toBe(true);
      expect(r.warnings).toContain('Total amount not found.');
    },
  );
  it.each(['Total', 'Total Amount', 'Grand Total', 'Amount Due'])(
    'keeps the explicit %s even when a subtotal follows it',
    (label) => {
      const r = parseInvoiceText(`${label}: INR 1,180\nSubtotal: INR 1,000`);
      expect(r.totalAmount).toBe(1180);
    },
  );
  it('extracts all header fields from a typical Indian invoice', () => {
    const r = parseInvoiceText(SAMPLE);
    expect(r.invoiceNumber).toBe('FF/2026/0457');
    expect(r.invoiceDate).toBe('2026-11-03');
    expect(r.dueDate).toBe('2026-11-18');
    expect(r.gstin).toBe('27AAPFU0939F1ZV');
    expect(r.gstinValid).toBe(true);
    expect(r.taxAmount).toBe(210);
    expect(r.totalAmount).toBe(124410.5);
    expect(r.supplierName).toBe('Fresh Farms Traders Pvt Ltd');
    expect(r.requiresReview).toBe(false);
    expect(r.confidence).toBe(1);
  });
  it('handles CRLF line endings', () => {
    expect(parseInvoiceText(SAMPLE.replace(/\n/g, '\r\n')).invoiceNumber).toBe(
      'FF/2026/0457',
    );
  });
  it('flags missing fields for human review instead of guessing', () => {
    const r = parseInvoiceText('some random text with no invoice data');
    expect(r.invoiceNumber).toBeNull();
    expect(r.totalAmount).toBeNull();
    expect(r.requiresReview).toBe(true);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  it('flags a bad GSTIN checksum', () => {
    const r = parseInvoiceText(
      SAMPLE.replace('27AAPFU0939F1ZV', '27AAPFU0939F1ZX'),
    );
    expect(r.gstinValid).toBe(false);
    expect(r.requiresReview).toBe(true);
  });
  it('does not take the due date as the invoice date', () => {
    const r = parseInvoiceText(
      'Invoice No: A1\nDue Date: 01/12/2026\nDate: 02/11/2026\nTotal: 100',
    );
    expect(r.invoiceDate).toBe('2026-11-02');
  });
  it('survives huge or hostile input quickly', () => {
    const t0 = Date.now();
    parseInvoiceText(
      'Invoice No: ' + '9'.repeat(100_000) + '\n' + 'total '.repeat(5_000),
    );
    expect(Date.now() - t0).toBeLessThan(1500);
  });
  it.each([
    ['Total: 12,50', 12.5, 'INR'],
    ['Total: € 1.234,56', 1234.56, 'EUR'],
    ['Total: $1,234.56', 1234.56, 'USD'],
    ['Total: AED 500.00', 500, 'AED'],
    ['Total: 1.234,56 €', 1234.56, 'EUR'],
    ['Total: 1 234,56 EUR', 1234.56, 'EUR'],
    ['Total: AED500.00', 500, 'AED'],
  ])('parses %s -> %s %s', (line, amount, currency) => {
    const r = parseInvoiceText(line);
    expect(r.totalAmount).toBe(amount);
    expect(r.currency).toBe(currency);
  });
  it('does not attach a currency code on the next line', () => {
    const r = parseInvoiceText('Total: 100\nAED Foods LLC');
    expect(r.totalAmount).toBe(100);
    expect(r.currency).toBe('INR');
  });
  it('uses restaurant settings for US invoices (MDY dates, USD currency)', () => {
    const r = parseInvoiceText(
      `Sysco Restaurant Supply\nInvoice #: SYS-901\nDate: 04/03/2026\nDue Date: 04/18/2026\nTotal: 1,234.56`,
      { country: 'US', currency: 'USD' },
    );
    expect(r.invoiceNumber).toBe('SYS-901');
    expect(r.invoiceDate).toBe('2026-04-03');
    expect(r.dueDate).toBe('2026-04-18');
    expect(r.totalAmount).toBe(1234.56);
    expect(r.currency).toBe('USD');
    expect(r.requiresReview).toBe(false);
  });
  it('disambiguates $ using the restaurant dollar currency (e.g. CAD)', () => {
    const r = parseInvoiceText('Total: $245.50', {
      country: 'CA',
      currency: 'CAD',
    });
    expect(r.totalAmount).toBe(245.5);
    expect(r.currency).toBe('CAD');
  });
  it('uses restaurant settings for EU invoices (DMY dates, comma decimal, EUR)', () => {
    const r = parseInvoiceText(
      `Metro Deutschland GmbH\nInvoice No: DE-2026-11\nDate: 04/03/2026\nTotal: 1.234,50`,
      { country: 'DE', currency: 'EUR' },
    );
    expect(r.invoiceDate).toBe('2026-03-04');
    expect(r.totalAmount).toBe(1234.5);
    expect(r.currency).toBe('EUR');
    expect(r.requiresReview).toBe(false);
    const thousandsOnly = parseInvoiceText('Total: 1.234', {
      country: 'DE',
      currency: 'EUR',
    });
    expect(thousandsOnly.totalAmount).toBe(1234);
    expect(thousandsOnly.currency).toBe('EUR');
  });
  it('uses restaurant settings for Gulf invoices (DMY dates, dot decimal, AED)', () => {
    const r = parseInvoiceText(
      `Al Maya Foodstuff LLC\nInvoice No: AE-778\nDate: 04/03/2026\nTotal: AED 500.00`,
      { country: 'AE', currency: 'AED' },
    );
    expect(r.invoiceDate).toBe('2026-03-04');
    expect(r.totalAmount).toBe(500);
    expect(r.currency).toBe('AED');
    expect(r.requiresReview).toBe(false);
    const noSymbol = parseInvoiceText('Total: 750.25', {
      country: 'AE',
      currency: 'AED',
    });
    expect(noSymbol.totalAmount).toBe(750.25);
    expect(noSymbol.currency).toBe('AED');
  });
  it('does not glue a neighbouring number onto the total', () => {
    expect(parseInvoiceText('Total 12 450.00').totalAmount).toBe(12);
    expect(parseInvoiceText('Total: 100 2026').totalAmount).toBe(100);
  });
});
