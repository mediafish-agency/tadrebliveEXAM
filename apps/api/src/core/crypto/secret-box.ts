// Copied from ECMS Pro apps/api/src/core/crypto/secret-box.ts (commit 22554e87); env keys renamed, ECMS AAD helpers replaced.
/**
 * Secrets at rest (the Moodle token and the Odoo device token in a session row): AES-256-GCM with a 12-byte random IV
 * and an AAD that binds the value to its session and field (sessionAad below: a value copied into another row does
 * not open). Sealed format: `v1.{kid}.{iv}.{tag}.{ct}` (base64url parts), `kid` = the first 8 hex characters of
 * sha256(key), so the key that sealed a value is known without trying every key.
 *
 * Keys come from env: EXAM_SECRET_KEY (seals and opens) and EXAM_SECRET_KEYS_OLD (comma-separated, open only, during a
 * rotation). A value sealed with an old key opens and reports `needsReseal`. Sessions live at most 30 days, so a
 * rotation needs no reseal job: keep the old key for 30 days, then drop it.
 *
 * Errors never carry the plaintext, the sealed value or a key.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';

export type SecretBoxErrorCode = 'key_missing' | 'bad_format' | 'unknown_key' | 'decrypt_failed';

export class SecretBoxError extends Error {
  constructor(readonly code: SecretBoxErrorCode) {
    super(`secret box: ${code}`);
    this.name = 'SecretBoxError';
  }
}

interface Key {
  kid: string;
  bytes: Buffer;
}

export interface SecretBox {
  /** a current key is configured (seal / open possible) */
  readonly ready: boolean;
  /** kid of the current key (null without one) */
  readonly currentKid: string | null;
  seal(plain: string, aad: string): string;
  /** `needsReseal`: sealed with an old key (or an older format) */
  open(sealed: string, aad: string): { plain: string; needsReseal: boolean };
  /** sealed with something else than the current key (no decryption) */
  needsReseal(sealed: string): boolean;
  /** the kid a value was sealed with (null when the format is not ours) */
  kidOf(sealed: string): string | null;
}

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const kidOfKey = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 8);

function toKey(b64: string): Key {
  const bytes = Buffer.from(b64.trim(), 'base64');
  if (bytes.length !== 32) throw new Error('secret box: a key must be 32 bytes (base64)');
  return { kid: kidOfKey(bytes), bytes };
}

const b64u = (b: Buffer): string => b.toString('base64url');

interface Parts {
  kid: string;
  iv: Buffer;
  tag: Buffer;
  ct: Buffer;
}

function parse(sealed: string): Parts | null {
  const p = sealed.split('.');
  if (p.length !== 5 || p[0] !== VERSION || !/^[0-9a-f]{8}$/.test(p[1]!)) return null;
  const [iv, tag, ct] = [p[2]!, p[3]!, p[4]!].map((x) => Buffer.from(x, 'base64url'));
  if (iv!.length !== IV_BYTES || tag!.length !== TAG_BYTES || !ct!.length) return null;
  return { kid: p[1]!, iv: iv!, tag: tag!, ct: ct! };
}

/**
 * A secret box over explicit keys (base64): `current` seals and opens, `old` only open. Tests and the reseal CLI use
 * this; the app uses secretBox() (env keys).
 */
export function createSecretBox(current: string | null | undefined, old: readonly string[] = []): SecretBox {
  const cur = current ? toKey(current) : null;
  const keys = new Map<string, Key>();
  for (const k of old.filter(Boolean).map(toKey)) keys.set(k.kid, k);
  if (cur) keys.set(cur.kid, cur);

  return {
    ready: !!cur,
    currentKid: cur?.kid ?? null,
    seal(plain: string, aad: string): string {
      if (!cur) throw new SecretBoxError('key_missing');
      const iv = randomBytes(IV_BYTES);
      const c = createCipheriv('aes-256-gcm', cur.bytes, iv);
      c.setAAD(Buffer.from(aad, 'utf8'));
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return [VERSION, cur.kid, b64u(iv), b64u(c.getAuthTag()), b64u(ct)].join('.');
    },
    open(sealed: string, aad: string): { plain: string; needsReseal: boolean } {
      if (!cur) throw new SecretBoxError('key_missing');
      const p = parse(sealed);
      if (!p) throw new SecretBoxError('bad_format');
      const key = keys.get(p.kid);
      if (!key) throw new SecretBoxError('unknown_key');
      try {
        const d = createDecipheriv('aes-256-gcm', key.bytes, p.iv);
        d.setAAD(Buffer.from(aad, 'utf8'));
        d.setAuthTag(p.tag);
        const plain = Buffer.concat([d.update(p.ct), d.final()]).toString('utf8');
        return { plain, needsReseal: key.kid !== cur.kid };
      } catch {
        throw new SecretBoxError('decrypt_failed');
      }
    },
    needsReseal(sealed: string): boolean {
      const p = parse(sealed);
      return !p || !cur || p.kid !== cur.kid;
    },
    kidOf(sealed: string): string | null {
      return parse(sealed)?.kid ?? null;
    },
  };
}

let shared: SecretBox | null = null;

/** The process-wide box from EXAM_SECRET_KEY / EXAM_SECRET_KEYS_OLD (built once). */
export function secretBox(): SecretBox {
  if (!shared) {
    const e = env();
    shared = createSecretBox(e.EXAM_SECRET_KEY ?? null, (e.EXAM_SECRET_KEYS_OLD ?? '').split(',').map((k) => k.trim()).filter(Boolean));
  }
  return shared;
}

/** Tests only: replace the process-wide box (null = rebuild from env on next use). */
export function setSecretBoxForTests(box: SecretBox | null): void {
  shared = box;
}

/** AAD of a value sealed into a session row: bound to the row (a value copied into another session does not open). */
export const sessionAad = (sessionIdHash: string, field: 'moodle_token' | 'device_token'): string => `exam:session:${sessionIdHash}:${field}`;
