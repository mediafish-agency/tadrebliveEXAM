// Copied from ECMS Pro apps/api/src/site-kit/html.ts (commit 22554e87), unchanged.
/**
 * The site-kit HTML builder (docs/SAAS-DESIGN.md §1.1): a tagged template that escapes EVERY interpolated value unless it
 * is a `SafeHtml`. A SafeHtml is produced only inside site-kit — by `html` itself, by the components built on it and by
 * richtext.ts (Markdown with html:false) — never from data: CMS texts, query values, plan names and media alt texts are
 * plain strings and always come out escaped.
 *
 * Rules for template authors (site-kit only):
 *  - attribute values are always double-quoted (`href="${url}"`): escaping covers `&<>"'`, so a quoted value can never
 *    break out of its attribute;
 *  - URLs reach `href` / `src` only through url.ts (`safeHref`, `localizeHref`) or media.ts (`/files/` paths), never raw;
 *  - `trusted()` wraps markup site-kit itself authored (the mock drawings, the icon sprite); it is not exported by the
 *    seam (api.ts), so the API's preview and ecms-site cannot mint SafeHtml from data.
 */

const BRAND: unique symbol = Symbol('site-kit.SafeHtml');

/** Markup site-kit vouches for: interpolated as is. */
export interface SafeHtml {
  readonly [BRAND]: true;
  readonly html: string;
}

/** What a template accepts: SafeHtml stays, text is escaped, nullish / false render nothing, arrays concatenate. */
export type HtmlValue = SafeHtml | string | number | null | undefined | false | readonly HtmlValue[];

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape text for element content and double-quoted attribute values. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

export const isSafeHtml = (v: unknown): v is SafeHtml => typeof v === 'object' && v !== null && (v as Partial<SafeHtml>)[BRAND] === true;

/**
 * A SafeHtml is never a string: `'<p>' + safe` would print "[object Object]" (or worse, invite an unescaped concat), so
 * coercing one throws and the tests catch it. Interpolate it into `html` or read `.html`.
 */
function noCoercion(): never {
  throw new Error('site-kit: a SafeHtml was coerced to a string; interpolate it into html`` instead');
}

/** Wrap markup authored by site-kit itself (never data). */
export function trusted(markup: string): SafeHtml {
  return Object.freeze({ [BRAND]: true as const, html: markup, [Symbol.toPrimitive]: noCoercion });
}

export const EMPTY: SafeHtml = trusted('');

function render(v: HtmlValue): string {
  if (v === null || v === undefined || v === false) return '';
  if (typeof v === 'string') return esc(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (isSafeHtml(v)) return v.html;
  if (Array.isArray(v)) return v.map(render).join('');
  return ''; // anything else (objects, booleans) never reaches a page
}

/** The tagged template: `html\`<p>${text}</p>\`` escapes `text`. */
export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) out += render(values[i]) + (strings[i + 1] ?? '');
  return trusted(out);
}

/** Concatenate fragments (optionally with a SafeHtml separator). */
export function join(parts: readonly HtmlValue[], sep: SafeHtml = EMPTY): SafeHtml {
  return trusted(parts.map(render).filter((s) => s !== '').join(sep.html));
}

/** ` name="value"` pairs; null / undefined / false are left out, true renders the bare name. Names are site-kit literals. */
export function attrs(map: Readonly<Record<string, string | number | boolean | null | undefined>>): SafeHtml {
  let out = '';
  for (const [name, value] of Object.entries(map)) {
    if (value === null || value === undefined || value === false) continue;
    if (!/^[a-z][a-z0-9-]*$/.test(name)) continue;
    out += value === true ? ` ${name}` : ` ${name}="${esc(String(value))}"`;
  }
  return trusted(out);
}

/** The string a SafeHtml (or any template value) renders to. */
export const toHtml = (v: HtmlValue): string => render(v);
