// Copied from ECMS Pro apps/api/src/site-kit/richtext.ts (commit 22554e87), unchanged.
/**
 * Rich text of the public sites (docs/SAAS-DESIGN.md §5.3 "Security"; @ecms/shared site/richtext.ts): blog / help
 * bodies, the `rich-text` block, FAQ answers and legal pages are Markdown. The renderer follows MARKDOWN_OPTIONS —
 * `html: false` (raw HTML is text: every character of the source is escaped), `linkify: true` (bare https URLs become
 * links), `breaks: false` (a newline inside a paragraph is a space), `typographer: false` — and adds the site's rules:
 *  - links only to targets `isSafeHref` accepts (javascript:, data:, http:, protocol-relative … render as plain text),
 *    same-site paths localized for the English site, external ones with rel="noopener";
 *  - images only from uploaded files (`isAllowedImageSrc`: `/files/…`); anything else renders its alt text;
 *  - the body's highest heading becomes `h2` (the page owns its `h1`) and the others keep their distance (the outline
 *    never skips a level); h2 / h3 get ids for the table of contents;
 *  - a blockquote whose first line is `[!info]` / `[!tip]` / `[!warning]` is a callout;
 *  - numbers in text are left-to-right isolates (num.ts).
 * Linkify follows markdown-it's with `fuzzyLink: false`: only `https://…` URLs and `<https://…>` autolinks become links
 * (no bare `www.` / `example.com`); `validateLink` is `isSafeHref`, images `isAllowedImageSrc`.
 * Supported syntax: ATX headings, paragraphs, emphasis / strong, inline code, fenced code, block quotes, ordered and
 * bullet lists (nested), GFM tables, thematic breaks, links, images, autolinks and hard breaks (two spaces / `\`).
 * markdown-it is NOT a dependency (decision recorded in docs/CONTRACTS.md «Phase 1 integration»): this module is its
 * linear-time drop-in for the subset the CMS editor offers (MARKDOWN_TOOLBAR) and the seeded posts use, and the only
 * place to change if it ever becomes one.
 */
import { CALLOUT_RE, isAllowedImageSrc, type Lang } from '@exam/shared';
import { attrs, html, join, trusted, type SafeHtml } from './html.js';
import { t } from './i18n.js';
import { numText } from './num.js';
import { linkRel, localizeHref } from './url.js';

export interface MarkdownOptions {
  lang: Lang;
  /** prefix of heading ids (unique per page when several bodies share one) */
  idPrefix?: string;
  /** the intrinsic size of an uploaded image (`/files/…`), when known (no layout shift) */
  imageSize?: (src: string) => { width: number; height: number } | null;
}

export interface MarkdownHeading {
  id: string;
  level: 2 | 3;
  text: string;
}

export interface MarkdownResult {
  html: SafeHtml;
  headings: MarkdownHeading[];
}

/* ------------------------------------------------------------------ blocks */

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'para'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; blocks: Block[]; callout: string | null }
  | { kind: 'list'; ordered: boolean; start: number; tight: boolean; items: Block[][] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'hr' };

const RE = {
  blank: /^\s*$/,
  heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  fence: /^ {0,3}(`{3,}|~{3,})(.*)$/,
  quote: /^ {0,3}> ?(.*)$/,
  bullet: /^( {0,3})([-*+])([ \t]+)(.*)$/,
  ordered: /^( {0,3})(\d{1,9})([.)])([ \t]+)(.*)$/,
  tableDelim: /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
};

const MAX_DEPTH = 8;

function isListStart(line: string): boolean {
  return RE.bullet.test(line) || RE.ordered.test(line);
}

/** A line that interrupts a paragraph (CommonMark-ish). */
function interrupts(line: string): boolean {
  return RE.heading.test(line) || RE.hr.test(line) || RE.fence.test(line) || RE.quote.test(line) || isListStart(line);
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '|') { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function parseBlocks(lines: string[], depth = 0): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (RE.blank.test(line)) { i++; continue; }

    const fence = RE.fence.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`).test(lines[i]!)) body.push(lines[i++]!);
      i++; // the closing fence (or the end)
      out.push({ kind: 'code', text: body.join('\n') });
      continue;
    }

    const heading = RE.heading.exec(line);
    if (heading) {
      out.push({ kind: 'heading', level: heading[1]!.length, text: (heading[2] ?? '').trim() });
      i++;
      continue;
    }

    if (RE.hr.test(line)) { out.push({ kind: 'hr' }); i++; continue; }

    if (RE.quote.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && !RE.blank.test(lines[i]!)) {
        const q = RE.quote.exec(lines[i]!);
        if (q) inner.push(q[1]!);
        else if (interrupts(lines[i]!)) break;
        else inner.push(lines[i]!); // lazy continuation
        i++;
      }
      let callout: string | null = null;
      const first = CALLOUT_RE.exec((inner[0] ?? '').trim());
      if (first) { callout = first[1]!; inner.shift(); }
      out.push({ kind: 'quote', callout, blocks: depth < MAX_DEPTH ? parseBlocks(inner, depth + 1) : [{ kind: 'para', text: inner.join(' ') }] });
      continue;
    }

    if (isListStart(line)) {
      const ordered = RE.ordered.test(line);
      const first = ordered ? RE.ordered.exec(line)! : RE.bullet.exec(line)!;
      const start = ordered ? Number(first[2]) : 1;
      const items: string[][] = [];
      let tight = true;
      let sawBlank = false;
      while (i < lines.length) {
        const cur = lines[i]!;
        const m = ordered ? RE.ordered.exec(cur) : RE.bullet.exec(cur);
        if (m && (ordered ? m[3] === first[3] : m[2] === first[2])) {
          if (sawBlank && items.length) tight = false;
          sawBlank = false;
          const indent = m[1]!.length + (ordered ? m[2]!.length + 1 : 1) + Math.min(m[ordered ? 4 : 3]!.length, 4);
          const item = [ordered ? m[5]! : m[4]!];
          i++;
          while (i < lines.length) {
            const next = lines[i]!;
            if (RE.blank.test(next)) { item.push(''); i++; continue; }
            const lead = /^ */.exec(next)![0].length;
            if (lead >= indent) { item.push(next.slice(indent)); i++; continue; }
            // a lazy paragraph continuation (only right after text, never after a blank line)
            if (item[item.length - 1] !== '' && !interrupts(next)) { item.push(next.trim()); i++; continue; }
            break;
          }
          while (item.length && item[item.length - 1] === '') { item.pop(); sawBlank = true; }
          if (item.some((x) => x === '')) tight = false;
          items.push(item);
          continue;
        }
        break;
      }
      out.push({ kind: 'list', ordered, start, tight, items: items.map((it) => (depth < MAX_DEPTH ? parseBlocks(it, depth + 1) : [{ kind: 'para', text: it.join(' ') }])) });
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && RE.tableDelim.test(lines[i + 1]!)) {
      const head = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && !RE.blank.test(lines[i]!) && lines[i]!.includes('|')) rows.push(splitRow(lines[i++]!));
      out.push({ kind: 'table', head, rows: rows.map((r) => head.map((_, c) => r[c] ?? '')) });
      continue;
    }

    const para: string[] = [line];
    i++;
    while (i < lines.length && !RE.blank.test(lines[i]!) && !interrupts(lines[i]!)) para.push(lines[i++]!);
    out.push({ kind: 'para', text: para.join('\n') });
  }
  return out;
}

/* ------------------------------------------------------------------ inline */

const PUNCT_ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
/** linkify: a bare https URL (http and others stay text); trailing punctuation is not part of it */
const BARE_URL = /^https:\/\/[^\s<>"'`]+/;

/**
 * Nesting of inline constructs (a link's text, emphasis inside emphasis) rendered as markup; deeper content is plain
 * text. Real content nests two or three levels; the cap keeps hostile input from exhausting the stack.
 */
const MAX_INLINE_DEPTH = 12;

/**
 * The matching `]` of every `[` of `src` (-1 when unclosed), in one pass with the same rules as a scan from that `[`
 * (a backslash hides the next character; brackets nest). Linear, so a body of `[[[[…` stays cheap.
 */
function bracketPairs(src: string): Int32Array {
  const close = new Int32Array(src.length).fill(-1);
  const open: number[] = [];
  for (let k = 0; k < src.length; k++) {
    const c = src.charCodeAt(k);
    if (c === 0x5c) k++; // '\'
    else if (c === 0x5b) open.push(k); // '['
    else if (c === 0x5d && open.length) close[open.pop()!] = k; // ']'
  }
  return close;
}

/**
 * The inline renderer. Every step is linear in the input (CMS bodies are up to 100 000 characters and the API's
 * preview renders them on its own event loop): brackets are paired once per text, an emphasis delimiter with no closer
 * is not searched again, trailing spaces are counted instead of re-scanned, and nesting is capped.
 */
class Inline {
  private depth = 0;

  constructor(private readonly opts: MarkdownOptions) {}

  render(src: string): SafeHtml {
    if (this.depth >= MAX_INLINE_DEPTH) return numText(src);
    this.depth++;
    try {
      return this.renderRun(src);
    } finally {
      this.depth--;
    }
  }

  private renderRun(src: string): SafeHtml {
    const parts: SafeHtml[] = [];
    let text = '';
    // spaces typed after the last other character: a hard break when 2+ of them end a line
    let spaces = 0;
    const put = (s: string) => {
      if (spaces) { text += ' '.repeat(spaces); spaces = 0; }
      text += s;
    };
    const flush = () => {
      if (spaces) { text += ' '.repeat(spaces); spaces = 0; }
      if (text) { parts.push(numText(text)); text = ''; }
    };
    let pairs: Int32Array | null = null;
    const pairsOf = () => (pairs ??= bracketPairs(src));
    // emphasis delimiters ('*', '**', '_', '__') found to have no closer after an opener: none after a later one either
    const unclosed = new Set<string>();
    let i = 0;
    while (i < src.length) {
      const c = src[i]!;
      if (c === ' ') { spaces++; i++; continue; }
      // backslash escape, or a hard break before a newline
      if (c === '\\') {
        if (src[i + 1] === '\n') { flush(); parts.push(trusted('<br>')); i += 2; continue; }
        if (src[i + 1] && PUNCT_ESCAPABLE.test(src[i + 1]!)) { put(src[i + 1]!); i += 2; continue; }
      }
      // newline: two trailing spaces = hard break; otherwise a space (breaks: false)
      if (c === '\n') {
        if (spaces >= 2) { spaces = 0; flush(); parts.push(trusted('<br>')); }
        else spaces = 1;
        i++;
        continue;
      }
      if (c === '`') {
        let n = 1;
        while (src[i + n] === '`') n++;
        const run = '`'.repeat(n);
        const end = src.indexOf(run, i + n);
        if (end > 0) {
          flush();
          parts.push(html`<code>${src.slice(i + n, end).replace(/\n/g, ' ').trim()}</code>`);
          i = end + n;
          continue;
        }
        put(run);
        i += n;
        continue;
      }
      if (c === '!' && src[i + 1] === '[') {
        const link = parseLink(src, i + 1, pairsOf());
        if (link) { flush(); parts.push(this.image(link.text, link.href)); i = link.end; continue; }
      }
      if (c === '[') {
        const link = parseLink(src, i, pairsOf());
        if (link) { flush(); parts.push(this.link(link.href, this.render(link.text), link.text)); i = link.end; continue; }
      }
      if (c === '<') {
        const auto = /^<(https:\/\/[^\s<>]+|mailto:[^\s<>@]+@[^\s<>]+)>/.exec(src.slice(i));
        if (auto) { flush(); parts.push(this.link(auto[1]!, numText(auto[1]!.replace(/^mailto:/, '')), auto[1]!)); i += auto[0].length; continue; }
      }
      if ((c === 'h') && (i === 0 || /[\s(]/.test(src[i - 1]!))) {
        const m = BARE_URL.exec(src.slice(i));
        if (m) {
          const url = m[0].replace(/[.,:;!?)\]]+$/, '');
          flush();
          parts.push(this.link(url, html`${url}`, url));
          i += url.length;
          continue;
        }
      }
      if (c === '*' || c === '_') {
        const em = this.emphasis(src, i, unclosed);
        if (em) { flush(); parts.push(em.html); i = em.end; continue; }
      }
      put(c);
      i++;
    }
    flush();
    return join(parts);
  }

  /**
   * `*…*` / `**…**` / `_…_` / `__…__` opening at `i`. Whether a delimiter closes depends on the delimiter alone (its
   * neighbours), never on the opener, so once an opener finds no closer, no later opener of that delimiter can:
   * `unclosed` remembers it and the search is never repeated (linear on `*a *a *a …`).
   */
  private emphasis(src: string, i: number, unclosed: Set<string>): { html: SafeHtml; end: number } | null {
    const c = src[i]!;
    let n = 1;
    while (src[i + n] === c) n++;
    const size = Math.min(n, 2);
    const delim = c.repeat(size);
    const before = i > 0 ? src[i - 1]! : ' ';
    const after = src[i + n] ?? ' ';
    if (/\s/.test(after)) return null; // not left-flanking
    if (c === '_' && /[\p{L}\p{N}]/u.test(before)) return null; // snake_case stays text
    if (unclosed.has(delim)) return null;
    let j = i + size;
    while (j < src.length) {
      const k = src.indexOf(delim, j);
      if (k < 0) break;
      const prev = src[k - 1] ?? ' ';
      const next = src[k + size] ?? ' ';
      const closes = !/\s/.test(prev) && (c === '*' || !/[\p{L}\p{N}]/u.test(next)) && (size === 2 || src[k + 1] !== c || src[k + 2] === c);
      if (closes && k > i + size) {
        const inner = this.render(src.slice(i + size, k));
        return { html: size === 2 ? html`<strong>${inner}</strong>` : html`<em>${inner}</em>`, end: k + size };
      }
      j = k + 1;
    }
    unclosed.add(delim);
    return null;
  }

  private link(rawHref: string, label: SafeHtml, plain: string): SafeHtml {
    const href = localizeHref(rawHref, this.opts.lang);
    if (!href) return plain.length ? label : trusted('');
    const { rel, target } = linkRel(href);
    return html`<a class="link"${attrs({ href, rel, target })}>${label}</a>`;
  }

  private image(alt: string, src: string): SafeHtml {
    if (!isAllowedImageSrc(src)) return numText(alt);
    const size = this.opts.imageSize?.(src) ?? null;
    return html`<img${attrs({ src, alt, width: size?.width, height: size?.height, loading: 'lazy', decoding: 'async' })}>`;
  }
}

/** `[text](href "title")` starting at `at` (the `[`; `pairs` = bracketPairs(src)); null when it is not a well-formed inline link. */
function parseLink(src: string, at: number, pairs: Int32Array): { text: string; href: string; end: number } | null {
  const k = pairs[at] ?? -1;
  if (k < 0 || src[k + 1] !== '(') return null;
  const m = /^\(\s*(<[^<>\n]*>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/.exec(src.slice(k + 1));
  if (!m) return null;
  const href = m[1]!.replace(/^<|>$/g, '');
  return { text: src.slice(at + 1, k), href, end: k + 1 + m[0].length };
}

/* ------------------------------------------------------------------ rendering */

/** A heading id: ASCII words of the text, or `h-<n>` (Arabic headings). */
function headingId(text: string, n: number, prefix: string, used: Set<string>): string {
  const ascii = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  let id = `${prefix}${ascii && /[a-z]/.test(ascii) ? ascii : `h-${n}`}`;
  while (used.has(id)) id += '-x';
  used.add(id);
  return id;
}

/** Plain text of inline Markdown (the TOC and heading ids); bounded quantifiers keep it linear on `[[[[…`. */
const plainText = (src: string): string =>
  src.slice(0, 2000).replace(/!?\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1').replace(/[*_`]+/g, '').replace(/\\(.)/g, '$1').trim();

/** Render Markdown to safe HTML (and the h2 / h3 headings for a table of contents). */
export function renderMarkdown(md: string, opts: MarkdownOptions): MarkdownResult {
  const inline = new Inline(opts);
  const headings: MarkdownHeading[] = [];
  const used = new Set<string>();
  const prefix = opts.idPrefix ?? '';
  let n = 0;

  const lines = md.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const blocks = parseBlocks(lines);
  // the body's highest heading becomes h2 (the page owns the h1) and the others keep their distance, so the outline
  // never skips a level («### …» alone is an h2; «# A / ## B» is h2 / h3)
  const top = Math.min(6, ...blocks.filter((b): b is Extract<Block, { kind: 'heading' }> => b.kind === 'heading').map((b) => b.level));
  const block = (b: Block, tightItem = false): SafeHtml => {
    switch (b.kind) {
      case 'heading': {
        const level = Math.min(Math.max(b.level - top + 2, 2), 4);
        if (level === 2 || level === 3) {
          const text = plainText(b.text);
          const id = headingId(text, ++n, prefix, used);
          headings.push({ id, level, text });
          return level === 2 ? html`<h2 id="${id}">${inline.render(b.text)}</h2>` : html`<h3 id="${id}">${inline.render(b.text)}</h3>`;
        }
        return html`<h4>${inline.render(b.text)}</h4>`;
      }
      case 'para':
        return tightItem ? inline.render(b.text.trim()) : html`<p>${inline.render(b.text.trim())}</p>`;
      case 'code':
        return html`<pre dir="ltr"><code>${b.text}</code></pre>`;
      case 'hr':
        return html`<hr>`;
      case 'quote': {
        const body = join(b.blocks.map((x) => block(x)));
        return b.callout ? html`<aside class="callout callout-${b.callout}">${body}</aside>` : html`<blockquote>${body}</blockquote>`;
      }
      case 'list': {
        const items = b.items.map((it) => html`<li>${join(it.map((x) => block(x, b.tight)))}</li>`);
        return b.ordered ? html`<ol${attrs({ start: b.start !== 1 ? b.start : null })}>${items}</ol>` : html`<ul>${items}</ul>`;
      }
      case 'table': {
        const head = b.head.map((h) => html`<th scope="col">${inline.render(h)}</th>`);
        const rows = b.rows.map((r) => html`<tr>${r.map((c) => html`<td>${inline.render(c)}</td>`)}</tr>`);
        // a table wider than a phone scrolls inside its frame: the frame is a named, focusable region, so the keyboard
        // can scroll it too (WCAG 2.1.1; axe scrollable-region-focusable)
        const label = t('tableLabel', opts.lang, { cols: b.head.map(plainText).filter(Boolean).join(opts.lang === 'ar' ? '، ' : ', ') });
        return html`<div class="table-wrap" role="region" tabindex="0"${attrs({ 'aria-label': label })}><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
      }
    }
  };

  const out = join(blocks.map((b) => block(b)));
  return { html: out, headings };
}

/** Markdown → safe HTML (no table of contents). */
export const markdown = (md: string, lang: Lang, opts: Omit<MarkdownOptions, 'lang'> = {}): SafeHtml => renderMarkdown(md, { ...opts, lang }).html;
