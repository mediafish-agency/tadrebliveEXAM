// Copied from ECMS Pro apps/api/test/cms/tokens.spec.ts (commit 22554e87), changed: exam: the site key vectors are in test/site/server.spec.ts; redactPath hides only the preview token.
/**
 * Secrets of the CMS that never touch the database:
 *  - preview tokens (site-preview/preview-token.ts): a token opens its page until it expires (5 minutes for the
 *    editor, 24 hours for a share link) and nothing else; a forged, altered, truncated or foreign-key token is refused;
 *  - the HKDF derivations from EXAM_SECRET_KEY (cms/site-key.ts): stable, independent per label, never the secret;
 *  - the access log never shows a preview token (core/http/request-log.ts);
 *  - a rendered draft is always sandboxed, framed by 'self' only, never cached, indexed or sent as a Referer, whatever
 *    the renderer returned (site-preview/preview-headers.ts).
 */
import { describe, expect, it } from 'vitest';
import { CMS_PREVIEW_TTL, previewPath } from '@exam/shared';
import { PREVIEW_TOKEN_KEY_INFO, SITE_KEY_INFO, deriveSecretKey, siteKeyFrom } from '../../src/cms/site-key.js';
import { redactPath } from '../../src/core/http/request-log.js';
import { PREVIEW_CSP, previewResponseHeaders } from '../../src/site-preview/preview-headers.js';
import { mintPreviewToken, verifyPreviewToken } from '../../src/site-preview/preview-token.js';

const SECRET = Buffer.alloc(32, 7).toString('base64');
const OTHER = Buffer.alloc(32, 9).toString('base64');
const key = deriveSecretKey(SECRET, PREVIEW_TOKEN_KEY_INFO);
const now = new Date('2026-10-08T12:00:00Z');
const later = (sec: number) => new Date(now.getTime() + sec * 1000);

describe('preview tokens', () => {
  it('open their page until they expire: 5 minutes for the editor, 24 hours for a share link', () => {
    const editor = mintPreviewToken({ scope: 'platform', target: 'page', id: 12, kind: 'editor' }, now, key);
    expect(editor.expiresAt.getTime() - now.getTime()).toBe(CMS_PREVIEW_TTL.editorSec * 1000);
    expect(verifyPreviewToken(editor.token, later(299), key)).toEqual({ scope: 'platform', target: 'page', id: 12, exp: Math.floor(editor.expiresAt.getTime() / 1000), kind: 'editor' });
    const post = mintPreviewToken({ scope: 'platform', target: 'post', id: 12, kind: 'editor' }, now, key);
    expect(verifyPreviewToken(post.token, now, key)).toMatchObject({ target: 'post', id: 12 });
    expect(verifyPreviewToken(editor.token, later(300), key)).toBeNull();
    const share = mintPreviewToken({ scope: 'platform', target: 'page', id: 12, kind: 'share' }, now, key);
    expect(verifyPreviewToken(share.token, later(CMS_PREVIEW_TTL.shareSec - 1), key)?.kind).toBe('share');
    expect(verifyPreviewToken(share.token, later(CMS_PREVIEW_TTL.shareSec), key)).toBeNull();
    // URL-safe as it is
    expect(previewPath(editor.token)).toBe(`/__preview/${editor.token}`);
    expect(editor.token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  });

  it('refuse a token signed with another key, altered, re-pointed at another page, or malformed', () => {
    const { token } = mintPreviewToken({ scope: 'platform', target: 'page', id: 12, kind: 'editor' }, now, key);
    expect(verifyPreviewToken(token, now, deriveSecretKey(OTHER, PREVIEW_TOKEN_KEY_INFO))).toBeNull();
    // the site key (another label of the same secret) does not sign previews
    expect(verifyPreviewToken(token, now, deriveSecretKey(SECRET, SITE_KEY_INFO))).toBeNull();
    const [p, m] = token.split('.') as [string, string];
    const payload = Buffer.from(p, 'base64url').toString();
    const forged = Buffer.from(payload.replace('.12.', '.13.')).toString('base64url');
    expect(verifyPreviewToken(`${forged}.${m}`, now, key)).toBeNull();
    // a page's token never opens the post of the same id
    const asPost = Buffer.from(payload.replace('.page.', '.post.')).toString('base64url');
    expect(verifyPreviewToken(`${asPost}.${m}`, now, key)).toBeNull();
    const longer = Buffer.from(payload.replace(/\.(\d+)\.e$/, (_, exp: string) => `.${Number(exp) + 86_400}.e`)).toString('base64url');
    expect(verifyPreviewToken(`${longer}.${m}`, now, key)).toBeNull();
    const flipped = m.slice(0, -1) + (m.endsWith('A') ? 'B' : 'A');
    for (const t of [`${p}.${flipped}`, `${p}.`, p, '', `${p}.${m}.x`, '../../etc/passwd', `${p}%2e${m}`]) expect(verifyPreviewToken(t, now, key), t).toBeNull();
  });

  it('refuse a well-signed token whose lifetime exceeds its kind (a key leak cannot mint eternal links)', () => {
    const { token } = mintPreviewToken({ scope: 'platform', target: 'page', id: 3, kind: 'share' }, later(10 * 86_400), key);
    expect(verifyPreviewToken(token, now, key)).toBeNull();
  });
});

describe('keys derived from EXAM_SECRET_KEY', () => {
  it('are stable, independent per label, and never the secret itself', () => {
    expect(siteKeyFrom(SECRET)).toBe(siteKeyFrom(SECRET));
    expect(siteKeyFrom(SECRET)).not.toBe(siteKeyFrom(OTHER));
    expect(deriveSecretKey(SECRET, SITE_KEY_INFO).equals(deriveSecretKey(SECRET, PREVIEW_TOKEN_KEY_INFO))).toBe(false);
    expect(siteKeyFrom(SECRET)).not.toContain(SECRET);
    expect(siteKeyFrom(SECRET)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});


describe('redactPath: the preview token never reaches the access log', () => {
  const tok = mintPreviewToken({ scope: 'platform', target: 'page', id: 1, kind: 'share' }, now, key).token;

  it('hides a preview token, keeping the rest', () => {
    expect(redactPath(`/__preview/${tok}`)).toBe('/__preview/:token');
    expect(redactPath(`//__preview//${tok}`)).toBe('//__preview/:token');
    expect(redactPath(`/__PREVIEW/${tok}`)).toBe('/__PREVIEW/:token');
  });

  it('leaves ordinary paths alone', () => {
    for (const p of ['/api/admin/cms/pages/3/preview-token', '/api/admin/cms/pages/3/share-link', '/about', '/__site/purge']) expect(redactPath(p)).toBe(p);
  });
});

describe('previewResponseHeaders: what a rendered draft is always sent with', () => {
  const forced = {
    'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  };

  it("keeps the renderer's sandboxed policy and HTML type, and enforces the rest", () => {
    const seam = { 'content-type': 'text/html; charset=utf-8', 'Content-Security-Policy': "sandbox allow-scripts; frame-ancestors 'self'; img-src 'self'", 'Content-Language': 'ar' };
    expect(previewResponseHeaders(seam)).toEqual({
      'Content-Type': 'text/html; charset=utf-8', 'Content-Language': 'ar', ...forced, 'Content-Security-Policy': "sandbox allow-scripts; frame-ancestors 'self'; img-src 'self'",
    });
  });

  it('passes only an allowlist of the renderer\'s headers, an HTML type, and no reporting directive (a report carries the token)', () => {
    const h = previewResponseHeaders({
      'Content-Type': 'text/html; charset=utf-7', 'Set-Cookie': 'ecms_at=x; Path=/', Refresh: '0; url=https://evil.example', Link: '<https://evil.example>; rel=preconnect',
      'Access-Control-Allow-Origin': '*', 'X-Custom': '1',
      'Content-Security-Policy': "sandbox allow-scripts; report-uri https://evil.example/r; frame-ancestors 'self'; Report-To leak",
    });
    expect(h).toEqual({ 'Content-Type': 'text/html; charset=utf-8', ...forced, 'Content-Security-Policy': "sandbox allow-scripts; frame-ancestors 'self'" });
    expect(previewResponseHeaders({ 'content-type': 'image/svg+xml' })['Content-Type']).toBe('text/html; charset=utf-8');
  });

  it('never lets a renderer unsandbox, frame elsewhere, cache, index or leak the token', () => {
    for (const csp of [
      undefined, '', "default-src 'self'", "sandbox allow-scripts allow-same-origin; frame-ancestors 'self'", "sandbox allow-scripts allow-top-navigation; frame-ancestors 'self'",
      'sandbox allow-scripts allow-popups', "sandbox allow-scripts; frame-ancestors *", "frame-ancestors 'self'; sandbox allow-forms",
    ]) {
      const h = previewResponseHeaders({
        ...(csp === undefined ? {} : { 'Content-Security-Policy': csp }), 'x-frame-options': 'ALLOWALL', 'cache-control': 'public, max-age=600', 'Referrer-Policy': 'unsafe-url',
      });
      expect(h['Content-Security-Policy'], String(csp)).toBe(PREVIEW_CSP);
      expect(h).toMatchObject({ ...forced, 'Content-Type': 'text/html; charset=utf-8' });
      expect(Object.keys(h).filter((k) => /^(x-frame-options|cache-control|referrer-policy)$/i.test(k))).toEqual(['X-Frame-Options', 'Cache-Control', 'Referrer-Policy']);
    }
  });
});
