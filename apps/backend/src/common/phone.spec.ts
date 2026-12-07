import { normalisePhone, phoneDigits } from './phone';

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
