// Copied from ECMS Pro apps/api/test/lms/secret-box.spec.ts (commit 22554e87); AAD helper swapped for sessionAad.
/** core/crypto/secret-box.ts: AES-256-GCM with a session-bound AAD, key ids, rotation. */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import './test-env.js';
import { createSecretBox, kidOfKey, sessionAad, SecretBoxError } from '../src/core/crypto/secret-box.js';
import { isSecretKey } from '../src/config/env.js';

const key = () => randomBytes(32).toString('base64');
const SECRET = 'sk_lmsdev_' + 'q'.repeat(40);
const AAD = sessionAad('h1', 'moodle_token');

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof SecretBoxError ? e.code : `other:${(e as Error).message}`;
  }
  return undefined;
};

describe('secret box', () => {
  it('round-trips and never contains the plaintext', () => {
    const k = key();
    const box = createSecretBox(k);
    const sealed = box.seal(SECRET, AAD);
    expect(sealed).toMatch(/^v1\.[0-9a-f]{8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(sealed.split('.')[1]).toBe(kidOfKey(Buffer.from(k, 'base64')));
    expect(sealed).not.toContain(SECRET);
    expect(sealed).not.toContain(Buffer.from(SECRET).toString('base64url'));
    expect(box.open(sealed, AAD)).toEqual({ plain: SECRET, needsReseal: false });
    // a fresh IV every time
    expect(box.seal(SECRET, AAD)).not.toBe(sealed);
  });

  it('refuses another tenant (AAD), a tampered value and an unknown key', () => {
    const box = createSecretBox(key());
    const sealed = box.seal(SECRET, AAD);
    expect(code(() => box.open(sealed, sessionAad('h2', 'moodle_token')))).toBe('decrypt_failed');
    const parts = sealed.split('.');
    const ct = Buffer.from(parts[4]!, 'base64url');
    ct[0] = ct[0]! ^ 1;
    expect(code(() => box.open([...parts.slice(0, 4), ct.toString('base64url')].join('.'), AAD))).toBe('decrypt_failed');
    const tag = Buffer.from(parts[3]!, 'base64url');
    tag[3] = tag[3]! ^ 0x80;
    expect(code(() => box.open([parts[0], parts[1], parts[2], tag.toString('base64url'), parts[4]].join('.'), AAD))).toBe('decrypt_failed');
    expect(code(() => box.open('v1.zz.bad', AAD))).toBe('bad_format');
    expect(code(() => createSecretBox(key()).open(sealed, AAD))).toBe('unknown_key');
  });

  it('without a key nothing is sealed or opened', () => {
    const box = createSecretBox(null);
    expect(box.ready).toBe(false);
    expect(code(() => box.seal(SECRET, AAD))).toBe('key_missing');
    expect(code(() => box.open('v1.00000000.a.b.c', AAD))).toBe('key_missing');
  });

  it('opens values of an old key and reports needsReseal (rotation)', () => {
    const oldKey = key();
    const newKey = key();
    const sealedOld = createSecretBox(oldKey).seal(SECRET, AAD);
    const rotated = createSecretBox(newKey, [oldKey]);
    expect(rotated.needsReseal(sealedOld)).toBe(true);
    expect(rotated.open(sealedOld, AAD)).toEqual({ plain: SECRET, needsReseal: true });
    const resealed = rotated.seal(SECRET, AAD);
    expect(rotated.needsReseal(resealed)).toBe(false);
    expect(rotated.kidOf(resealed)).toBe(rotated.currentKid);
    // once the old key is removed, an unresealed value no longer opens
    expect(code(() => createSecretBox(newKey).open(sealedOld, AAD))).toBe('unknown_key');
  });

  it('errors carry no secret material', () => {
    const box = createSecretBox(key());
    const sealed = box.seal(SECRET, AAD);
    try {
      box.open(sealed, 'ecms:lms-secret:other');
    } catch (e) {
      const text = `${String(e)} ${JSON.stringify(e)} ${(e as Error).stack}`;
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(sealed);
    }
  });

  it('env key format: base64 of 32 bytes', () => {
    expect(isSecretKey(key())).toBe(true);
    expect(isSecretKey(randomBytes(16).toString('base64'))).toBe(false);
    expect(isSecretKey('not base64!')).toBe(false);
  });
});
