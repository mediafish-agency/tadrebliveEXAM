// Copied from ECMS Pro apps/api/src/site-preview/preview-token.ts (commit 22554e87), changed: the key from EXAM_SECRET_KEY (always configured: env.ts requires it).
/**
 * Stateless draft-preview tokens (docs/SAAS-DESIGN.md §1.4 item 7): `<payload>.<mac>`, both base64url, where payload =
 * `v1.<scope>.<page|post>.<id>.<expiresAtSec>.<e|s>` (e = the editor's 5-minute token, s = the 24-hour share link
 * «معاينة على الهاتف») and mac = HMAC-SHA256 under a key derived from EXAM_SECRET_KEY (HKDF, info 'exam:preview-token').
 * Nothing is stored: a token is valid until it expires (a shared link cannot be revoked short of rotating the key — it
 * only shows a draft, sandboxed and never indexed). The scope is the site_state scope: `platform` in Phase 1 (`t:<id>`
 * for a center's pages in Phase 3), and the preview answers a platform token on the platform host only. The target is
 * a CMS page or a blog / help post (§5.3: posts preview in the same frame).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CMS_PREVIEW_TTL } from '@exam/shared';
import { PREVIEW_TOKEN_KEY_INFO, envDerivedKey } from '../cms/site-key.js';

export type PreviewTokenKind = 'editor' | 'share';
export type PreviewTarget = 'page' | 'post';

export interface PreviewClaims {
  scope: string;
  target: PreviewTarget;
  /** the page's or the post's id */
  id: number;
  /** epoch seconds */
  exp: number;
  kind: PreviewTokenKind;
}

const VERSION = 'v1';
const KIND_CODE: Record<PreviewTokenKind, string> = { editor: 'e', share: 's' };
/** site_state scopes (site/dto.ts): `platform`, or `t:<tenantId>` (siteScopeForTenant, Phase 3) */
const SCOPE_RE = /^(?:platform|t:[1-9][0-9]{0,9})$/;
/** Base64url, a dot, base64url: anything else is refused before any decoding. */
const TOKEN_RE = /^[A-Za-z0-9_-]{8,120}\.[A-Za-z0-9_-]{43}$/;
const PAYLOAD_RE = /^v1\.(platform|t:[1-9][0-9]{0,9})\.(page|post)\.([1-9][0-9]{0,9})\.([0-9]{1,12})\.([es])$/;

export const PREVIEW_TTL_SEC: Record<PreviewTokenKind, number> = { editor: CMS_PREVIEW_TTL.editorSec, share: CMS_PREVIEW_TTL.shareSec };

const mac = (key: Buffer, payload: string): Buffer => createHmac('sha256', key).update(payload, 'utf8').digest();

/** The key from EXAM_SECRET_KEY. */
export const previewKey = (): Buffer => envDerivedKey(PREVIEW_TOKEN_KEY_INFO);

export function mintPreviewToken(claims: Omit<PreviewClaims, 'exp'>, now: Date, key: Buffer): { token: string; expiresAt: Date } {
  if (!SCOPE_RE.test(claims.scope) || (claims.target !== 'page' && claims.target !== 'post') || !Number.isInteger(claims.id) || claims.id <= 0) {
    throw new Error('preview token: bad claims');
  }
  const exp = Math.floor(now.getTime() / 1000) + PREVIEW_TTL_SEC[claims.kind];
  const payload = [VERSION, claims.scope, claims.target, claims.id, exp, KIND_CODE[claims.kind]].join('.');
  const token = `${Buffer.from(payload, 'utf8').toString('base64url')}.${mac(key, payload).toString('base64url')}`;
  return { token, expiresAt: new Date(exp * 1000) };
}

/** The claims of a valid, unexpired token; null otherwise (forged, altered, expired, malformed). */
export function verifyPreviewToken(token: string, now: Date, key: Buffer): PreviewClaims | null {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const [p64, m64] = token.split('.') as [string, string];
  const payload = Buffer.from(p64, 'base64url').toString('utf8');
  const given = Buffer.from(m64, 'base64url');
  const expected = mac(key, payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const m = PAYLOAD_RE.exec(payload);
  if (!m) return null;
  const exp = Number(m[4]);
  const kind: PreviewTokenKind = m[5] === 'e' ? 'editor' : 'share';
  const nowSec = Math.floor(now.getTime() / 1000);
  if (exp <= nowSec || exp - nowSec > PREVIEW_TTL_SEC[kind]) return null;
  return { scope: m[1]!, target: m[2] as PreviewTarget, id: Number(m[3]), exp, kind };
}
