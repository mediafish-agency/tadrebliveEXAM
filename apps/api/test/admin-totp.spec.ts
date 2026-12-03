/** The admin second factor (admin/totp.ts): RFC 6238 vectors, the ±1 window, replay, digits typed in Arabic, the seal. */
import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../src/core/crypto/secret-box.js';
import { base32Decode, base32Encode, normalizeTotpCode, openTotpState, sealTotpState, totpCode, verifyTotp } from '../src/admin/totp.js';

// RFC 6238 appendix B, SHA-1, key "12345678901234567890"; the RFC prints 8 digits, these are the last 6
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const VECTORS: [number, string][] = [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']];

describe('totp', () => {
  it('matches the RFC 6238 test vectors', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    for (const [t, code] of VECTORS) expect(totpCode(RFC_SECRET, t * 1000)).toBe(code);
    expect(base32Decode(RFC_SECRET)?.toString()).toBe('12345678901234567890');
    expect(base32Decode('not base32!')).toBeNull();
  });

  it('accepts one step either side, refuses further and refuses replays', () => {
    const now = 1_700_000_000_000;
    const at = (dt: number) => totpCode(RFC_SECRET, now + dt * 1000);
    expect(verifyTotp(RFC_SECRET, at(-30), now, null).ok).toBe(true);
    expect(verifyTotp(RFC_SECRET, at(30), now, null).ok).toBe(true);
    expect(verifyTotp(RFC_SECRET, at(-90), now, null)).toEqual({ ok: false, reason: 'invalid' });
    const first = verifyTotp(RFC_SECRET, at(0), now, null);
    expect(first.ok).toBe(true);
    expect(verifyTotp(RFC_SECRET, at(0), now, first.ok ? first.step : null)).toEqual({ ok: false, reason: 'replayed' });
    expect(verifyTotp(RFC_SECRET, '12345', now, null)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('reads Arabic-Indic and Persian digits and drops spaces', () => {
    expect(normalizeTotpCode('٢٨٧ ٠٨٢')).toBe('287082');
    expect(normalizeTotpCode('۲۸۷۰۸۲')).toBe('287082');
  });

  it('seals the state to one admin', () => {
    const box = createSecretBox(Buffer.alloc(32, 3).toString('base64'));
    const sealed = sealTotpState(box, 7, { v: 1, secret: RFC_SECRET, lastStep: 5 });
    expect(openTotpState(box, 7, sealed)).toEqual({ v: 1, secret: RFC_SECRET, lastStep: 5 });
    expect(openTotpState(box, 8, sealed)).toBeNull();
    expect(openTotpState(createSecretBox(Buffer.alloc(32, 4).toString('base64')), 7, sealed)).toBeNull();
  });
});
