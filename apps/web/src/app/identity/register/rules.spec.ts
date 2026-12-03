import '@angular/compiler'; // JIT: @taiga-ui/cdk loads Angular packages that are partially compiled
import { TuiDay } from '@taiga-ui/cdk';
import { describe, expect, it } from 'vitest';
import { EMAIL_RE, maskPhone, oldEnough, passwordChecks, passwordStrength, toPhone } from './rules';

describe('toPhone (APP account-signup.ts isValid)', () => {
  it('sends E.164, the picked ISO code and the national digits; Arabic digits too', () => {
    expect(toPhone('+201001234567', 'EG')).toEqual({ phone_e164: '+201001234567', phone_country_code: 'EG', phone_local: '1001234567' });
    expect(toPhone('+٢٠١٠٠١٢٣٤٥٦٧', 'EG')?.phone_e164).toBe('+201001234567');
    expect(toPhone('+966501234567', 'SA')?.phone_country_code).toBe('SA');
  });

  it('refuses an incomplete or empty number', () => {
    expect(toPhone('+2010012', 'EG')).toBeNull();
    expect(toPhone('', 'EG')).toBeNull();
  });
});

describe('maskPhone (APP account-otp-verify.ts)', () => {
  it('shows the calling code and the last 4 digits', () => {
    expect(maskPhone('+201001234567')).toBe('+20 *** *** 4567');
    expect(maskPhone('+966501234567')).toBe('+966 *** ** 4567');
  });
});

describe('password rules (APP account-password-setup.ts)', () => {
  it('asks for 8+ English characters, no spaces, and the same twice', () => {
    expect(passwordChecks('abcd1234', 'abcd1234')).toEqual({ length: true, english: true, spaces: true, match: true });
    expect(passwordChecks('كلمةسر123', 'x')).toEqual({ length: true, english: false, spaces: true, match: false });
    expect(passwordChecks('ab cd', 'ab cd')).toMatchObject({ length: false, spaces: false, match: true });
    expect(passwordChecks('', '').match).toBe(false);
  });

  it('rates strength from length and character kinds, weak at worst', () => {
    expect(passwordStrength('')).toBe(1);
    expect(passwordStrength('abcdefgh')).toBe(1);
    expect(passwordStrength('abcd1234')).toBe(2);
    expect(passwordStrength('Abcd1234')).toBe(3);
    expect(passwordStrength('Abcd1234!xyz')).toBe(4);
  });
});

describe('oldEnough (APP MIN_AGE_YEARS = 6)', () => {
  it('takes a child of exactly 6 years, not a day younger', () => {
    const today = new TuiDay(2026, 11, 3);
    expect(oldEnough(new TuiDay(2020, 11, 3), today)).toBe(true);
    expect(oldEnough(new TuiDay(2020, 11, 4), today)).toBe(false);
  });
});

describe('EMAIL_RE (APP account-more-contact.ts)', () => {
  it('matches the app', () => {
    expect(EMAIL_RE.test('a.b@example.co')).toBe(true);
    expect(EMAIL_RE.test('a@b')).toBe(false);
  });
});
