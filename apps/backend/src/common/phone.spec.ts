import { phonesMatch, toE164Digits, phoneKey } from './phone';

// Cases reported in issue #660: "Customer matching by last 10 digits fails
// outside 10-digit countries". Each row is [stored, typed, restaurant country, expected].
describe('phonesMatch - issue #660 country-aware matching', () => {
  it('matches a 9-digit Spanish local number against its +34 stored form', () => {
    expect(phonesMatch('+34 612 345 678', '612 345 678', 'ES')).toBe(true);
  });

  it('matches a UAE local number with trunk 0 against its +971 stored form', () => {
    expect(phonesMatch('+971 50 123 4567', '050 123 4567', 'AE')).toBe(true);
  });

  it('matches an 8-digit Singapore local number against its +65 stored form', () => {
    expect(phonesMatch('+65 8123 4567', '8123 4567', 'SG')).toBe(true);
  });

  it('does NOT match US and India numbers that happen to share a 10-digit suffix', () => {
    // +1 415 555 0100  vs  +91 41555 50100  share last 10 digits 4155550100
    // but are two different people.
    expect(phonesMatch('+1 415 555 0100', '+91 41555 50100', 'US')).toBe(false);
  });
});

describe('toE164Digits', () => {
  it('keeps already-international + numbers', () => {
    expect(toE164Digits('+34 612 345 678', 'ES')).toBe('34612345678');
    expect(toE164Digits('+971 50 123 4567', 'AE')).toBe('971501234567');
    expect(toE164Digits('+65 8123 4567', 'SG')).toBe('6581234567');
    expect(toE164Digits('+1 415 555 0100', 'US')).toBe('14155550100');
    expect(toE164Digits('+91 98765 43210', 'IN')).toBe('919876543210');
  });

  it('prepends the country calling code to local numbers', () => {
    expect(toE164Digits('612 345 678', 'ES')).toBe('34612345678');
    expect(toE164Digits('8123 4567', 'SG')).toBe('6581234567');
    expect(toE164Digits('98765 43210', 'IN')).toBe('919876543210');
  });

  it('drops the national trunk prefix (0) for UAE local numbers', () => {
    expect(toE164Digits('050 123 4567', 'AE')).toBe('971501234567');
  });

  it('does not double-prefix when a local number already starts with calling code', () => {
    expect(toE164Digits('919876543210', 'IN')).toBe('919876543210');
  });

  it('returns null for empty or too-short input', () => {
    expect(toE164Digits(null, 'IN')).toBeNull();
    expect(toE164Digits('', 'IN')).toBeNull();
    expect(toE164Digits('123', 'IN')).toBeNull();
  });
});

describe('phonesMatch - legacy fallback (no country)', () => {
  it('still matches Indian formats via last-10 key', () => {
    expect(phonesMatch('+91 98765 43210', '98765 43210')).toBe(true);
    expect(phonesMatch('9876543210', '9876543211')).toBe(false);
  });

  it('keeps phoneKey stable for indexing', () => {
    expect(phoneKey('+91 98765 43210')).toBe('9876543210');
    expect(phoneKey('09876543210')).toBe('9876543210');
    expect(phoneKey('123456')).toBe('123456');
    expect(phoneKey('12345')).toBeNull();
  });
});
