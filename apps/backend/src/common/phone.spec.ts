import {
  normalisePhone,
  phoneDigits,
  phoneKey,
  phonesMatch,
} from './phone';

describe('normalisePhone', () => {
  it('strips formatting but keeps a leading +', () => {
    expect(normalisePhone('+91 98765 43210')).toBe('+919876543210');
    expect(normalisePhone('+1 (555) 123-4567')).toBe('+15551234567');
  });

  it('stores bare numbers as digits only', () => {
    expect(normalisePhone('09876543210')).toBe('09876543210');
    expect(normalisePhone('98765 43210')).toBe('9876543210');
    expect(normalisePhone('  9876543210 ')).toBe('9876543210');
  });

  it('is idempotent and handles empty input', () => {
    expect(normalisePhone(normalisePhone('+91 98765 43210'))).toBe(
      '+919876543210',
    );
    expect(normalisePhone('')).toBe('');
    expect(phoneDigits('+91 (987) 65-43210')).toBe('919876543210');
    expect(phoneDigits(undefined)).toBe('');
  });
});

describe('phone identity', () => {
  it('keys by last 10 digits, else full digits, null below 6', () => {
    expect(phoneKey('+91 98765 43210')).toBe('9876543210');
    expect(phoneKey('09876543210')).toBe('9876543210');
    expect(phoneKey('9876543210')).toBe('9876543210');
    expect(phoneKey('123456')).toBe('123456');
    expect(phoneKey('12345')).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });

  it('treats format variants of one number as equivalent', () => {
    expect(phonesMatch('+91 98765 43210', '9876543210')).toBe(true);
    expect(phonesMatch('09876543210', '+919876543210')).toBe(true);
    expect(phonesMatch('9876543210', '9876543211')).toBe(false);
    expect(phonesMatch('12345', '12345')).toBe(false);
  });
});
