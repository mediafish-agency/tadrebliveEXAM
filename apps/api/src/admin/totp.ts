// Copied from ECMS Pro apps/api/src/auth/totp.ts (commit 22554e87), trimmed: no recovery codes (an operator resets a
// lost device with `npm run admin -- reset`), the issuer, the AAD prefix, and a local Arabic-Indic digit normalizer.
/**
 * The admin site's second factor (03 D6): RFC 6238 TOTP over node:crypto only — HMAC-SHA-1, 6 digits, 30-second
 * steps, ±1 step accepted (a phone clock a little off).
 *
 *  - secrets: 20 random bytes, base32 without padding (RFC 4648 §6), shown once by the server command as text and as
 *    an `otpauth://` URI;
 *  - the sealed state (`admin_user.totp_sealed`): `{v: 1, secret, lastStep}` as JSON, sealed with the secret box under
 *    the AAD `exam:totp-secret:<adminId>` (a value copied onto another admin's row does not open). `lastStep` is the
 *    last step a code was ACCEPTED for: a code of that step or an earlier one is refused (replay protection).
 *
 * All comparisons of codes are constant-time (timingSafeEqual over every candidate, no early exit). Nothing here logs.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SecretBox } from '../core/crypto/secret-box.js';

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SEC = 30;
/** steps accepted on each side of the current one */
export const TOTP_WINDOW = 1;
export const TOTP_SECRET_BYTES = 20;
export const TOTP_ISSUER = 'exam.tadreb.live admin';

/* ------------------------------------------------------------------ base32 (RFC 4648 §6, no padding) */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Decodes base32 (case-insensitive; spaces, dashes and `=` padding ignored); null when it is not base32. */
export function base32Decode(input: string): Buffer | null {
  const s = input.toUpperCase().replace(/[\s=-]/g, '');
  if (!s || !/^[A-Z2-7]+$/.test(s)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/* ------------------------------------------------------------------ HOTP / TOTP */

/** RFC 4226 HOTP: HMAC-SHA-1 of the 8-byte big-endian counter, dynamic truncation, `digits` decimal digits. */
export function hotp(key: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** The RFC 6238 time step of a moment (T0 = 0, X = 30 s). */
export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);

/** The code of a base32 secret at a moment (tests). */
export function totpCode(secret: string, nowMs: number = Date.now()): string {
  const key = base32Decode(secret);
  if (!key) throw new Error('totp: the secret is not base32');
  return hotp(key, totpStep(nowMs));
}

/** A new random secret (base32, 32 characters for 20 bytes). */
export const newTotpSecret = (): string => base32Encode(randomBytes(TOTP_SECRET_BYTES));

export type TotpCheck = { ok: true; step: number } | { ok: false; reason: 'invalid' | 'replayed' };

/**
 * Checks a 6-digit code against the steps now−1 … now+1. Every candidate is compared (constant time, no early exit);
 * a code whose step is not after `lastStep` is a replay. `code` must already be normalized (normalizeTotpCode).
 */
export function verifyTotp(secret: string, code: string, nowMs: number, lastStep: number | null): TotpCheck {
  const key = base32Decode(secret);
  if (!key || !/^\d{6}$/.test(code)) return { ok: false, reason: 'invalid' };
  const now = totpStep(nowMs);
  const given = Buffer.from(code, 'utf8');
  let fresh: number | null = null;
  let used = false;
  for (let step = now - TOTP_WINDOW; step <= now + TOTP_WINDOW; step++) {
    // every candidate is compared (timingSafeEqual runs first); the earliest step not used yet wins
    const same = timingSafeEqual(Buffer.from(hotp(key, step), 'utf8'), given);
    if (!same) continue;
    if (lastStep !== null && step <= lastStep) used = true;
    else if (fresh === null) fresh = step;
  }
  if (fresh !== null) return { ok: true, step: fresh };
  return { ok: false, reason: used ? 'replayed' : 'invalid' };
}

/** `otpauth://totp/<issuer>:<email>?secret=…&issuer=…&algorithm=SHA1&digits=6&period=30` (Key Uri Format). */
export function otpauthUrl(account: string, secret: string): string {
  const issuer = encodeURIComponent(TOTP_ISSUER);
  return `otpauth://totp/${issuer}:${encodeURIComponent(account)}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SEC}`;
}

/** What was typed in the code field: Arabic-Indic and Persian digits → Latin, spaces dropped. */
export const normalizeTotpCode = (raw: string): string =>
  raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/\s/g, '');

/* ------------------------------------------------------------------ the sealed state */

export interface TotpState {
  v: 1;
  /** base32 */
  secret: string;
  /** the last step a code was accepted for (null: none yet) */
  lastStep: number | null;
}

/** AAD of an admin's sealed TOTP state: bound to the admin (admin_user.id). */
export const totpSecretAad = (adminId: number): string => `exam:totp-secret:${adminId}`;

export function sealTotpState(box: SecretBox, adminId: number, state: TotpState): string {
  return box.seal(JSON.stringify(state), totpSecretAad(adminId));
}

/** The opened state; null when it does not open (no key, an unknown key, tampered, another admin's) or is malformed. */
export function openTotpState(box: SecretBox, adminId: number, sealed: string | null | undefined): TotpState | null {
  if (!sealed || !box.ready) return null;
  try {
    const s = JSON.parse(box.open(sealed, totpSecretAad(adminId)).plain) as Partial<TotpState>;
    if (s.v !== 1 || typeof s.secret !== 'string' || !base32Decode(s.secret)) return null;
    const lastStep = typeof s.lastStep === 'number' && Number.isSafeInteger(s.lastStep) ? s.lastStep : null;
    return { v: 1, secret: s.secret, lastStep };
  } catch {
    return null;
  }
}
