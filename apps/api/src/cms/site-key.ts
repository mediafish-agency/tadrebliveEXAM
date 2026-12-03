// Copied from ECMS Pro apps/api/src/cms/site-key.ts (commit 22554e87), changed: EXAM_SECRET_KEY and exam: labels.
/**
 * Keys derived from EXAM_SECRET_KEY (HKDF-SHA256, empty salt, a purpose label as `info`), so the BFF, the site server
 * and the operators never handle a second secret (03 D10):
 *  - the site key `X-ECMS-Site-Key` on `POST 127.0.0.1:SITE_PORT/__site/purge` (info 'exam:site-key'): the BFF sends
 *    it, the site server checks it with isValidSiteKey();
 *  - the preview token key (info 'exam:preview-token').
 * A different label gives an independent key, and none of them reveals EXAM_SECRET_KEY. No Nest, no DB: the site
 * server imports this module as it is.
 */
import { hkdfSync, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export const SITE_KEY_INFO = 'exam:site-key';
export const PREVIEW_TOKEN_KEY_INFO = 'exam:preview-token';

/** HKDF-SHA256 of the base64 secret (32 bytes) for `info`. */
export function deriveSecretKey(secretB64: string, info: string, length = 32): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secretB64, 'base64'), Buffer.alloc(0), Buffer.from(info, 'utf8'), length));
}

/** The derived key of `info` from EXAM_SECRET_KEY. */
export const envDerivedKey = (info: string): Buffer => deriveSecretKey(env().EXAM_SECRET_KEY, info);

/** The `X-ECMS-Site-Key` value (base64url) for a secret. */
export const siteKeyFrom = (secretB64: string): string => deriveSecretKey(secretB64, SITE_KEY_INFO).toString('base64url');

/** This deployment's site key. */
export const siteKey = (): string => siteKeyFrom(env().EXAM_SECRET_KEY);

/** Constant-time check of a received `X-ECMS-Site-Key` (ecms-site's /__site/* guard). */
export function isValidSiteKey(received: string | null | undefined, expected: string | null = siteKey()): boolean {
  if (!expected || typeof received !== 'string') return false;
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
