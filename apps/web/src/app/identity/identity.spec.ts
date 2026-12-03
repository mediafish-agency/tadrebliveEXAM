import '@angular/compiler'; // JIT: identifier.ts is a component file (Angular packages are partially compiled)
import { describe, expect, it } from 'vitest';
import { toIdentifier } from './identifier';
import { passwordProblem } from './password';

describe('toIdentifier (APP credentials.ts getE164Phone / isValidAccountOrEmail)', () => {
  it('sends a valid phone in E.164, Arabic digits included', () => {
    expect(toIdentifier('phone', '+201001234567', '')).toEqual({ identifier: '+201001234567', mode: 'phone' });
    expect(toIdentifier('phone', '+٢٠١٠٠١٢٣٤٥٦٧', '')).toEqual({ identifier: '+201001234567', mode: 'phone' });
    expect(toIdentifier('phone', '+966501234567', '')?.identifier).toBe('+966501234567');
  });

  it('sends nothing for an incomplete or invalid phone', () => {
    expect(toIdentifier('phone', '+20100123', '')).toBeNull();
    expect(toIdentifier('phone', '', '')).toBeNull();
  });

  it('takes an email or an account number of 3+ digits, trimmed', () => {
    expect(toIdentifier('account_email', '', ' 10023 ')).toEqual({ identifier: '10023', mode: 'account_email' });
    expect(toIdentifier('account_email', '', '١٠٠٢٣')?.identifier).toBe('10023');
    expect(toIdentifier('account_email', '', 'a@b.co')?.identifier).toBe('a@b.co');
    expect(toIdentifier('account_email', '', '12')).toBeNull();
    expect(toIdentifier('account_email', '', 'a@b')).toBeNull();
    expect(toIdentifier('account_email', '', 'ali')).toBeNull();
  });
});

describe('passwordProblem (Odoo _pwd_policy_error)', () => {
  it('asks for 8+ characters, no spaces, a match, and a change', () => {
    expect(passwordProblem('short', 'short')).toBe('password.too_short');
    expect(passwordProblem('has space1', 'has space1')).toBe('password.spaces');
    expect(passwordProblem('samesame1', 'samesame1', 'samesame1')).toBe('password.same');
    expect(passwordProblem('goodpass1', 'goodpass2')).toBe('password.mismatch');
    expect(passwordProblem('goodpass1', 'goodpass1', 'oldpass12')).toBeNull();
  });
});
