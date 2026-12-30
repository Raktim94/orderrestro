// Pulls the header fields out of pasted/copied supplier-invoice text so the
// "record invoice" form can be pre-filled. Pure and dependency-free: it runs
// the same on Linux, macOS, Windows, Android and iOS because it only sees a
// string. Nothing here is trusted - the caller shows the result for a human
// to confirm, and `warnings` says exactly what needs a second look.

export type DateOrder = 'DMY' | 'MDY';
export type DecimalSeparator = '.' | ',';

export interface InvoiceParseOptions {
  /** ISO 3166-1 alpha-2 branch country (e.g. 'IN', 'US', 'DE', 'AE'). */
  country?: string;
  /** ISO 4217 restaurant currency (e.g. 'INR', 'USD', 'EUR', 'AED'). */
  currency?: string;
  /** Override date order; otherwise derived from `country` (default 'DMY'). */
  dateOrder?: DateOrder;
  /** Override decimal separator; otherwise derived from `country` (default '.'). */
  decimalSeparator?: DecimalSeparator;
}

export interface ParsedInvoice {
  invoiceNumber: string | null;
  invoiceDate: string | null; // YYYY-MM-DD
  dueDate: string | null; // YYYY-MM-DD
  supplierName: string | null;
  gstin: string | null;
  gstinValid: boolean | null;
  taxAmount: number | null;
  totalAmount: number | null;
  currency: string | null;
  confidence: number; // 0..1, share of the four key fields found
  requiresReview: boolean;
  warnings: string[];
}

export const MAX_INVOICE_TEXT = 20_000;

const MDY_COUNTRIES = new Set(['US', 'PH', 'FM', 'MH', 'PW']);

const COMMA_DECIMAL_COUNTRIES = new Set([
  'AD',
  'AL',
  'AM',
  'AO',
  'AR',
  'AT',
  'AZ',
  'BA',
  'BE',
  'BG',
  'BO',
  'BR',
  'BY',
  'CL',
  'CM',
  'CO',
  'CR',
  'CU',
  'CV',
  'CY',
  'CZ',
  'DE',
  'DK',
  'DZ',
  'EC',
  'EE',
  'ES',
  'FI',
  'FO',
  'FR',
  'GE',
  'GR',
  'HR',
  'HU',
  'ID',
  'IS',
  'IT',
  'KZ',
  'LT',
  'LU',
  'LV',
  'MD',
  'ME',
  'MK',
  'MZ',
  'NL',
  'NO',
  'PE',
  'PL',
  'PT',
  'PY',
  'RO',
  'RS',
  'RU',
  'SE',
  'SI',
  'SK',
  'SM',
  'TN',
  'TR',
  'UA',
  'UY',
  'UZ',
  'VE',
  'VN',
  'ZA',
]);

const DOLLAR_CURRENCIES = new Set([
  'USD',
  'CAD',
  'AUD',
  'NZD',
  'SGD',
  'HKD',
  'MXN',
]);

const CURRENCY_TOKEN_TO_CODE: Record<string, string> = {
  '₹': 'INR',
  rs: 'INR',
  'rs.': 'INR',
  inr: 'INR',
  '€': 'EUR',
  eur: 'EUR',
  $: 'USD',
  us$: 'USD',
  usd: 'USD',
  ca$: 'CAD',
  cad: 'CAD',
  a$: 'AUD',
  aud: 'AUD',
  s$: 'SGD',
  sgd: 'SGD',
  nz$: 'NZD',
  nzd: 'NZD',
  '£': 'GBP',
  gbp: 'GBP',
  '¥': 'JPY',
  jpy: 'JPY',
  cny: 'CNY',
  aed: 'AED',
  sar: 'SAR',
  qar: 'QAR',
  kwd: 'KWD',
  bhd: 'BHD',
  omr: 'OMR',
  chf: 'CHF',
  zar: 'ZAR',
  brl: 'BRL',
  r$: 'BRL',
  mxn: 'MXN',
  '₺': 'TRY',
};

export function resolveInvoiceFormat(options?: InvoiceParseOptions): {
  country: string;
  defaultCurrency: string;
  dateOrder: DateOrder;
  decimalSeparator: DecimalSeparator;
} {
  const country = (options?.country ?? 'IN').trim().toUpperCase() || 'IN';
  const rawCurrency = (options?.currency ?? 'INR').trim().toUpperCase();
  const defaultCurrency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : 'INR';
  const dateOrder: DateOrder =
    options?.dateOrder ?? (MDY_COUNTRIES.has(country) ? 'MDY' : 'DMY');
  const decimalSeparator: DecimalSeparator =
    options?.decimalSeparator ??
    (COMMA_DECIMAL_COUNTRIES.has(country) ? ',' : '.');
  return { country, defaultCurrency, dateOrder, decimalSeparator };
}

function currencyFromToken(
  token: string | undefined,
  defaultCurrency: string,
): string | null {
  if (!token) return null;
  const key = token.trim().toLowerCase();
  if (key === '$') {
    return DOLLAR_CURRENCIES.has(defaultCurrency) ? defaultCurrency : 'USD';
  }
  return CURRENCY_TOKEN_TO_CODE[key] ?? null;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  )
    return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Parses 03/11/2026, 3-11-26, 2026-11-03, 3 Nov 2026, Nov 3, 2026.
 * Numeric slash/dash/dot dates follow `dateOrder` (defaults to 'DMY').
 */
export function parseDate(
  raw: string,
  dateOrder: DateOrder = 'DMY',
): string | null {
  const s = raw.trim();
  let m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) {
    return dateOrder === 'MDY'
      ? iso(+m[3], +m[1], +m[2])
      : iso(+m[3], +m[2], +m[1]);
  }
  m = s.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{2,4})\b/,
  );
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) {
    return iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  }
  m = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    return iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  }
  return null;
}

const GSTIN_RE = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/;
const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Verifies the GSTIN check character (mod-36 Luhn variant used by GSTN). */
export function gstinChecksumOk(gstin: string): boolean {
  if (gstin.length !== 15) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GST_CHARS.indexOf(gstin[i]);
    if (v < 0) return false;
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === gstin[14];
}

function isValidThousandsGrouping(intPart: string, thou: '.' | ','): boolean {
  if (!intPart.includes(thou)) return /^\d+$/.test(intPart);
  if (thou === ',') {
    // Standard 3-digit grouping OR Indian lakh grouping (e.g. 1,24,410).
    return (
      /^\d{1,3}(?:,\d{3})+$/.test(intPart) ||
      /^\d{1,2}(?:,\d{2})*,\d{3}$/.test(intPart)
    );
  }
  return /^\d{1,3}(?:\.\d{3})+$/.test(intPart);
}

/**
 * Parses amounts across Indian, US, EU and Gulf formats:
 * "1,23,456.78", "₹ 4,500", "Rs.250/-", "€ 1.234,56", "$1,234.56",
 * "AED 500.00", "12,50". A lone comma followed by 1-2 digits is always treated
 * as a decimal separator so "12,50" is never inflated to 1250.
 */
export function parseAmount(
  raw: string,
  decimalSeparator: DecimalSeparator = '.',
): number | null {
  const s = raw
    .trim()
    .replace(/\/-$/, '')
    .replace(
      /\b(?:us|ca|a|s|nz|r)\$|\b(?:rs\.?|inr|usd|eur|gbp|aed|sar|qar|kwd|bhd|omr|cad|aud|nzd|sgd|chf|jpy|cny|zar|brl|mxn)(?![A-Za-z])/gi,
      '',
    )
    .replace(/[₹€$£¥₺]/g, '')
    .replace(/[\u00a0\u202f\s]/g, '');

  if (!/^\d[\d.,]*$/.test(s)) return null;

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  let normalized: string | null = null;

  if (hasDot && hasComma) {
    // Last separator is unambiguously the decimal marker.
    const dec: '.' | ',' = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const thou: '.' | ',' = dec === '.' ? ',' : '.';
    const parts = s.split(dec);
    if (
      parts.length === 2 &&
      /^\d{1,2}$/.test(parts[1]) &&
      isValidThousandsGrouping(parts[0], thou)
    ) {
      normalized = `${parts[0].replaceAll(thou, '')}.${parts[1]}`;
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && /^\d{1,2}$/.test(parts[1])) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else if (decimalSeparator === '.' && isValidThousandsGrouping(s, ',')) {
      normalized = parts.join('');
    }
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length === 2 && /^\d{1,2}$/.test(parts[1])) {
      normalized = s;
    } else if (decimalSeparator === ',' && isValidThousandsGrouping(s, '.')) {
      normalized = parts.join('');
    }
  } else {
    normalized = s;
  }

  if (normalized === null) return null;
  const n = Number(normalized);
  return Number.isFinite(n) && n > 0 && n < 1_000_000_000 ? n : null;
}

const CURRENCY_TOKEN = String.raw`(?:(?:US|CA|A|S|NZ|R)\$|[₹€$£¥₺]|\b(?:rs\.?|inr|usd|eur|gbp|aed|sar|qar|kwd|bhd|omr|cad|aud|nzd|sgd|chf|jpy|cny|zar|brl|mxn)(?![A-Za-z]))`;
// A plain space groups thousands only before comma decimals ("1 234,56"):
// otherwise "Total 12 450.00" (quantity, amount) would be read as 12450.
const NUMBER = String.raw`(?:\d{1,3}(?:[\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d{1,3}(?: \d{3})+,\d{1,2}(?!\d)|\d+(?:[.,]\d+)*)`;
const AMOUNT = String.raw`(?:(${CURRENCY_TOKEN})[^\S\n]*)?(${NUMBER})(?:[^\S\n]*(${CURRENCY_TOKEN}))?`;

interface AmountMatch {
  amount: number;
  currencyToken: string | undefined;
}

function lastAmount(
  text: string,
  labels: string[],
  decimalSeparator: DecimalSeparator,
): AmountMatch | null {
  let found: AmountMatch | null = null;
  for (const label of labels) {
    const re = new RegExp(
      String.raw`\b${label}[^\S\n]*[:=-]?[^\S\n]*${AMOUNT}`,
      'gi',
    );
    for (const m of text.matchAll(re)) {
      const n = parseAmount(m[2], decimalSeparator);
      if (n !== null) {
        found = { amount: n, currencyToken: m[1] || m[3] };
      }
    }
    if (found !== null) return found; // earlier label = more specific
  }
  return null;
}

export function parseInvoiceText(
  input: string,
  options?: InvoiceParseOptions,
): ParsedInvoice {
  const { defaultCurrency, dateOrder, decimalSeparator } =
    resolveInvoiceFormat(options);
  const text = input.replace(/\r/g, '').slice(0, MAX_INVOICE_TEXT);
  const warnings: string[] = [];

  const numMatch = text.match(
    /(?:tax\s+)?(?:invoice|bill|inv)\s*(?:no\.?|number|num|#)\s*[:.#-]?\s*([A-Z0-9][A-Z0-9/_.-]{1,29})/i,
  );
  const invoiceNumber = numMatch ? numMatch[1].replace(/[.\-/]+$/, '') : null;

  let invoiceDate: string | null = null;
  for (const line of text.split('\n')) {
    if (/due|expir|valid/i.test(line)) continue;
    const m = line.match(/date\s*[:.-]?\s*(.{6,30})/i);
    if (m && (invoiceDate = parseDate(m[1], dateOrder))) break;
  }
  if (!invoiceDate) {
    // Fall back to the first date anywhere that isn't labelled due/expiry.
    for (const line of text.split('\n')) {
      if (/due|expir|valid/i.test(line)) continue;
      const d = parseDate(line, dateOrder);
      if (d) {
        invoiceDate = d;
        break;
      }
    }
  }
  const dueMatch = text.match(
    /(?:due\s*date|payment\s*due|pay\s*by|due\s*on)\s*[:.-]?\s*([^\n]{6,30})/i,
  );
  const dueDate = dueMatch ? parseDate(dueMatch[1], dateOrder) : null;

  const gm = text.toUpperCase().match(GSTIN_RE);
  const gstin = gm ? gm[1] : null;
  const gstinValid = gstin ? gstinChecksumOk(gstin) : null;
  if (gstin && !gstinValid)
    warnings.push('GSTIN found but its check character is wrong - verify it.');

  // Keep "Sub Total" and "Sub-Total" together so their second word cannot match "Total".
  const totalsText = text.replace(/\bsub[ \t\u00a0-]+total\b/gi, 'subtotal');
  const totalMatch = lastAmount(
    totalsText,
    [
      'grand\\s*total',
      'net\\s*payable',
      'amount\\s*payable',
      'total\\s*amount\\s*due',
      'amount\\s*due',
      'invoice\\s*total',
      'total\\s*invoice\\s*value',
      'total\\s*amount',
      'total',
    ],
    decimalSeparator,
  );
  const totalAmount = totalMatch?.amount ?? null;
  const currency =
    totalAmount !== null
      ? (currencyFromToken(totalMatch?.currencyToken, defaultCurrency) ??
        defaultCurrency)
      : null;

  const cgst =
    lastAmount(text, ['cgst(?:\\s*@?\\s*[\\d.]+%)?'], decimalSeparator)
      ?.amount ?? null;
  const sgst =
    lastAmount(
      text,
      ['sgst(?:\\s*@?\\s*[\\d.]+%)?', 'utgst(?:\\s*@?\\s*[\\d.]+%)?'],
      decimalSeparator,
    )?.amount ?? null;
  const igst =
    lastAmount(text, ['igst(?:\\s*@?\\s*[\\d.]+%)?'], decimalSeparator)
      ?.amount ?? null;
  const taxParts = [cgst, sgst, igst].filter((v): v is number => v !== null);
  const taxAmount = taxParts.length
    ? Math.round(taxParts.reduce((a, b) => a + b, 0) * 100) / 100
    : null;

  // Supplier = first meaningful line that is not a label/number-only line.
  const supplierName =
    text
      .split('\n')
      .map((l) => l.trim())
      .find(
        (l) =>
          l.length >= 3 &&
          l.length <= 80 &&
          /[A-Za-z]{3}/.test(l) &&
          !/invoice|bill|date|gst|total|page|original|duplicate|tax\b|^\W*$|^\d/i.test(
            l,
          ),
      ) ?? null;

  if (taxAmount !== null && totalAmount !== null && taxAmount > totalAmount) {
    warnings.push('Tax is larger than the total - check the amounts.');
  }
  if (!invoiceNumber) warnings.push('Invoice number not found.');
  if (!invoiceDate) warnings.push('Invoice date not found.');
  if (totalAmount === null) warnings.push('Total amount not found.');
  if (invoiceDate && dueDate && dueDate < invoiceDate)
    warnings.push('Due date is before the invoice date.');

  const key = [invoiceNumber, invoiceDate, totalAmount, supplierName];
  return {
    invoiceNumber,
    invoiceDate,
    dueDate,
    supplierName,
    gstin,
    gstinValid,
    taxAmount,
    totalAmount,
    currency,
    confidence: key.filter((v) => v !== null).length / key.length,
    requiresReview:
      !invoiceNumber ||
      !invoiceDate ||
      totalAmount === null ||
      gstinValid === false ||
      warnings.length > 0,
    warnings,
  };
}
