// Phone identity for customer matching. Stored customer phones are
// free-text as typed ("+91 98765 43210", "09876543210", "9876543210" can be
// three rows for one person), so identity is always compared on digits.
//
// Matching is country-aware. The indexed `phoneKey` column keeps the legacy
// last-10-digits suffix as a cheap candidate filter (existing rows are not
// migrated), but the authoritative comparison in `phonesMatch` normalises
// both numbers to E.164 using the restaurant branch country, so 8/9-digit
// national numbers (SG/AE/ES) match their country-coded stored form and two
// different countries that happen to share a 10-digit suffix do NOT match.

export type CountryCode = string; // ISO 3166-1 alpha-2

// ISO 3166-1 alpha-2 -> ITU-T E.164 country calling code (digits only).
const COUNTRY_CALLING_CODE: Record<string, string> = {
  IN: '91',
  US: '1',
  CA: '1',
  GB: '44',
  AU: '61',
  CN: '86',
  JP: '81',
  DE: '49',
  FR: '33',
  IT: '39',
  ES: '34',
  BR: '55',
  MX: '52',
  RU: '7',
  ZA: '27',
  NG: '234',
  EG: '20',
  KE: '254',
  SA: '966',
  AE: '971',
  SG: '65',
  MY: '60',
  TH: '66',
  VN: '84',
  PH: '63',
  ID: '62',
  PK: '92',
  BD: '880',
  LK: '94',
  NP: '977',
};

// National trunk prefix dropped when a local number is converted to
// international form (e.g. UAE local "050 123 4567" -> "501234567").
const TRUNK_PREFIX: Record<string, string> = {
  AE: '0',
  SA: '0',
  EG: '0',
  KE: '0',
  NG: '0',
  IN: '0',
  GB: '0',
  AU: '0',
  DE: '0',
  FR: '0',
  IT: '0',
  ES: '0',
  MY: '0',
  TH: '0',
  VN: '0',
  PH: '0',
  ID: '0',
  PK: '0',
  BD: '0',
  LK: '0',
  NP: '0',
  ZA: '0',
};

export function phoneDigits(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\D/g, '');
}

export function countryCallingCode(
  country?: CountryCode | null,
): string | null {
  if (!country) return null;
  return COUNTRY_CALLING_CODE[country.toUpperCase()] ?? null;
}

/**
 * Convert a stored/typed phone to E.164 digits (without the leading "+").
 * - A value starting with "+" is already international: keep its digits.
 * - A local value (no "+") is interpreted in `defaultCountry`: drop the
 *   national trunk prefix and prepend that country's calling code.
 * Returns null when the number cannot be normalised confidently.
 */
export function toE164Digits(
  raw: string | null | undefined,
  defaultCountry?: CountryCode | null,
): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const digits = phoneDigits(trimmed);
  if (!digits) return null;
  if (trimmed.startsWith('+')) {
    // Already international. E.164 numbers are at most 15 digits.
    return digits.length >= 8 && digits.length <= 15 ? digits : null;
  }
  const cc = countryCallingCode(defaultCountry);
  if (!cc) return null;
  const code = defaultCountry!.toUpperCase();
  const trunk = TRUNK_PREFIX[code];
  let national = digits;
  if (trunk && national.startsWith(trunk))
    national = national.slice(trunk.length);
  // A local number may already include the calling code (e.g. "9198..." in IN).
  const result = national.startsWith(cc) ? national : cc + national;
  // E.164 numbers are 8-15 digits total (country code + national number).
  return result.length >= 8 && result.length <= 15 ? result : null;
}

export function phoneKey(raw: string | null | undefined): string | null {
  const digits = phoneDigits(raw);
  if (digits.length >= 10) return digits.slice(-10);
  if (digits.length >= 6) return digits;
  return null;
}

/**
 * Authoritative phone identity comparison.
 * When `country` is known, both numbers are normalised to E.164 and compared
 * exactly, which handles country-code/trunk-prefix formatting and prevents
 * cross-country suffix collisions. Without a country (or when E.164
 * normalisation is impossible), falls back to the legacy last-10 key match.
 */
export function phonesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
  country?: CountryCode | null,
): boolean {
  const ea = toE164Digits(a, country);
  const eb = toE164Digits(b, country);
  if (ea && eb) return ea === eb;
  const ka = phoneKey(a);
  return ka !== null && ka === phoneKey(b);
}

// Canonical storage form for newly written phones: an optional leading "+"
// followed by digits only, so exact lookups stay stable going forward.
export function normalisePhone(raw: string): string {
  const trimmed = raw.trim();
  const digits = phoneDigits(trimmed);
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}
