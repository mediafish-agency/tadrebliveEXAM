// Copied from ECMS Pro apps/api/src/site-preview/preview-headers.ts (commit 22554e87), unchanged.
/**
 * The headers a rendered draft is sent with (GET /__preview/:token). The renderer is S1's (site-kit seam
 * renderPreviewDocument()), so the protections the preview relies on are guaranteed here as well: a sandboxed,
 * opaque-origin frame that only /admin may embed (`Content-Security-Policy: sandbox allow-scripts allow-popups;
 * frame-ancestors 'self'`, X-Frame-Options SAMEORIGIN), never indexed, cached or sent as a Referer, never sniffed, and
 * an HTML document. Of the renderer's other headers only an allowlist passes (a Set-Cookie, Refresh, Link or CORS header
 * would act on the platform host itself), and its policy loses any reporting directive (a report carries the page URL:
 * the token). A renderer regression can never unsandbox a draft. Pure (unit-tested in test/cms/tokens.spec.ts).
 */

/** The preview policy of the seam contract (docs/CONTRACTS.md «site-kit seam»). */
export const PREVIEW_CSP = "sandbox allow-scripts allow-popups; frame-ancestors 'self'";
/** Sandbox flags a preview may carry: never allow-same-origin (the frame must stay an opaque origin), top navigation… */
const SANDBOX_FLAGS = new Set(['allow-scripts', 'allow-popups']);
/** CSP directives that send the page's URL elsewhere: dropped from the renderer's policy. */
const REPORTING = new Set(['report-uri', 'report-to']);
/** Headers every rendered draft carries whatever the renderer returned. */
const FORCED_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
};
/** The renderer's own headers that pass (besides Content-Type and the policy, checked below). */
const PASSED = new Set(['content-language']);
const HTML_TYPE = 'text/html; charset=utf-8';

/**
 * The renderer's policy, without reporting directives, when it sandboxes the frame as the contract says (a subset of the
 * flags, framed by 'self' only); else the contract's.
 */
function previewCsp(csp: string | undefined): string {
  const dirs = (csp ?? '').split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0] && !REPORTING.has(d[0].toLowerCase()));
  const first = (name: string) => dirs.find((d) => d[0]!.toLowerCase() === name);
  const sandbox = first('sandbox');
  const ancestors = first('frame-ancestors');
  const ok = !!sandbox && sandbox.slice(1).every((f) => SANDBOX_FLAGS.has(f.toLowerCase())) && ancestors?.slice(1).join(' ') === "'self'";
  return ok ? dirs.map((d) => d.join(' ')).join('; ') : PREVIEW_CSP;
}

/** The seam's headers with the protections enforced: an HTML Content-Type, the policy, the forced headers, the allowlist. */
export function previewResponseHeaders(seam: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  let csp: string | undefined;
  let type: string | undefined;
  for (const [k, v] of Object.entries(seam)) {
    const lower = k.toLowerCase();
    if (lower === 'content-security-policy') csp ??= v;
    else if (lower === 'content-type') type ??= v;
    else if (PASSED.has(lower)) out[k] = v;
  }
  const html = type !== undefined && /^text\/html\s*(?:;\s*charset=utf-8\s*)?$/i.test(type) ? type : HTML_TYPE;
  return { 'Content-Type': html, ...out, ...FORCED_HEADERS, 'Content-Security-Policy': previewCsp(csp) };
}
