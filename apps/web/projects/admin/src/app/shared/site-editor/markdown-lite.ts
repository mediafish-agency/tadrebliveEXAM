// Copied from ECMS Pro apps/web/src/app/shared/site-editor/markdown-lite.ts (commit 22554e87), unchanged.
/**
 * An approximate reading of a post's Markdown for the editor's own preview, while the API offers no post preview
 * through the site renderer (the sandboxed /__preview iframe the pages use). It covers what the toolbar writes
 * (markdown-toolbar.ts: bold, ## / ###, lists, quotes, links, library images, callouts) plus italics, inline code,
 * fenced code, rules and bare https links (MARKDOWN_OPTIONS.linkify). The result is a tree the preview component draws
 * with plain Angular bindings — no HTML string is ever produced or inserted, raw HTML in the text stays text (as with
 * markdown-it html:false), links keep only isSafeHref targets and images only isAllowedImageSrc ones.
 * Bounded work: a paragraph longer than MD_INLINE_MAX characters is shown as plain text, so a 100 000-character body
 * never makes the editor slow. Pure; markdown-lite.spec.ts.
 */
import { CALLOUT_RE, isAllowedImageSrc, isSafeHref, type CalloutKind } from '@exam/shared';

export type MdInline =
  | { t: 'text'; text: string }
  | { t: 'strong' | 'em'; children: MdInline[] }
  | { t: 'code'; text: string }
  | { t: 'link'; href: string; children: MdInline[] }
  | { t: 'img'; src: string; alt: string };

export type MdBlock =
  | { t: 'h'; level: 2 | 3 | 4; children: MdInline[] }
  | { t: 'p'; children: MdInline[] }
  | { t: 'ul'; items: MdInline[][] }
  | { t: 'ol'; start: number; items: MdInline[][] }
  | { t: 'quote'; callout: CalloutKind | null; blocks: MdBlock[] }
  | { t: 'code'; text: string }
  | { t: 'hr' };

/** Inline markup is read in paragraphs up to this length; a longer one is plain text. */
export const MD_INLINE_MAX = 5000;
/** Nesting depth of quotes and inline markup the preview follows. */
const MAX_DEPTH = 4;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_RE = /^ {0,3}>\s?/;
const BULLET_RE = /^ {0,3}[-*+]\s+/;
const ORDERED_RE = /^ {0,3}(\d{1,9})[.)]\s+/;

const isBlockStart = (line: string): boolean =>
  FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line) || BULLET_RE.test(line) || ORDERED_RE.test(line);

/** The blocks of a Markdown text. */
export function parseMarkdownLite(md: string, depth = 0): MdBlock[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const mark = fence[1]!;
      // a closing fence: the same character, at least as many, and nothing else on the line
      const closes = (l: string) => {
        const t = l.trim();
        return t.length >= mark.length && [...t].every((ch) => ch === mark[0]);
      };
      const body: string[] = [];
      i++;
      while (i < lines.length && !closes(lines[i]!)) body.push(lines[i++]!);
      i++; // the closing fence (or the end)
      out.push({ t: 'code', text: body.join('\n') });
      continue;
    }
    const h = HEADING_RE.exec(line);
    if (h) {
      // the page title is the h1: a body heading is at least an h2
      const level = Math.min(4, Math.max(2, h[1]!.length)) as 2 | 3 | 4;
      out.push({ t: 'h', level, children: parseInline(h[2] ?? '') });
      i++;
      continue;
    }
    if (HR_RE.test(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (QUOTE_RE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i]!)) inner.push(lines[i++]!.replace(QUOTE_RE, ''));
      const first = inner.findIndex((l) => l.trim());
      const callout = first >= 0 ? CALLOUT_RE.exec(inner[first]!.trim()) : null;
      if (callout) inner.splice(first, 1);
      const text = inner.join('\n');
      out.push({
        t: 'quote',
        callout: callout ? (callout[1] as CalloutKind) : null,
        blocks: depth < MAX_DEPTH ? parseMarkdownLite(text, depth + 1) : [{ t: 'p', children: [{ t: 'text', text }] }],
      });
      continue;
    }
    const ordered = ORDERED_RE.exec(line);
    if (BULLET_RE.test(line) || ordered) {
      const re = ordered ? ORDERED_RE : BULLET_RE;
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        if (re.test(l)) items.push(l.replace(re, ''));
        else if (l.trim() && /^\s{2,}/.test(l) && items.length) items[items.length - 1] += ` ${l.trim()}`;
        else break;
        i++;
      }
      const parsed = items.map((t) => parseInline(t));
      out.push(ordered ? { t: 'ol', start: Number(ordered[1]), items: parsed } : { t: 'ul', items: parsed });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !(para.length && isBlockStart(lines[i]!))) para.push(lines[i++]!.trim());
    out.push({ t: 'p', children: parseInline(para.join(' ')) });
  }
  return out;
}

/** `[text](href "title")` starting at `at` (the `[`): its text, target and the index after it; null when it is not one. */
function linkAt(src: string, at: number): { text: string; href: string; end: number } | null {
  let level = 0;
  let close = -1;
  for (let j = at; j < src.length && j < at + 1000; j++) {
    const c = src[j];
    if (c === '\\') j++;
    else if (c === '[') level++;
    else if (c === ']' && --level === 0) {
      close = j;
      break;
    }
  }
  if (close < 0 || src[close + 1] !== '(') return null;
  const m = /^\(\s*<?([^\s()<>]*)>?(?:\s+"[^"]*")?\s*\)/.exec(src.slice(close + 1, close + 600));
  if (!m) return null;
  return { text: src.slice(at + 1, close), href: m[1]!, end: close + 1 + m[0].length };
}

/** The next `marker` after `from` (not escaped), within `limit` characters; -1 when none. */
function closing(src: string, marker: string, from: number, limit = 2000): number {
  const stop = Math.min(src.length, from + limit);
  for (let j = from; j < stop; j++) {
    if (src[j] === '\\') {
      j++;
      continue;
    }
    if (src.startsWith(marker, j) && j > from) return j;
  }
  return -1;
}

const ESCAPABLE = /[\\`*_[\]()#+\-.!>{}|~]/;

/** The inline nodes of one paragraph / heading / list item. */
export function parseInline(src: string, depth = 0): MdInline[] {
  if (src.length > MD_INLINE_MAX) return [{ t: 'text', text: src }];
  const out: MdInline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', text: buf });
    buf = '';
  };
  const inner = (s: string): MdInline[] => (depth < MAX_DEPTH ? parseInline(s, depth + 1) : [{ t: 'text', text: s }]);
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === '\\' && i + 1 < src.length && ESCAPABLE.test(src[i + 1]!)) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1 && end - i < 2000) {
        flush();
        out.push({ t: 'code', text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (c === '!' && src[i + 1] === '[') {
      const m = linkAt(src, i + 1);
      if (m) {
        flush();
        // only uploaded files are images; anything else shows its alt text
        if (isAllowedImageSrc(m.href)) out.push({ t: 'img', src: m.href, alt: m.text });
        else buf += m.text;
        i = m.end;
        continue;
      }
    }
    if (c === '[') {
      const m = linkAt(src, i);
      if (m) {
        flush();
        const children = inner(m.text);
        if (isSafeHref(m.href)) out.push({ t: 'link', href: m.href, children });
        else out.push(...children);
        i = m.end;
        continue;
      }
    }
    if ((c === '*' || c === '_') && src[i + 1] === c) {
      const end = closing(src, c + c, i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'strong', children: inner(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if ((c === '*' || (c === '_' && (i === 0 || !/[\p{L}\p{N}]/u.test(src[i - 1]!)))) && src[i + 1] !== ' ' && src[i + 1] !== c) {
      const end = closing(src, c, i + 1);
      if (end > i + 1 && src[end - 1] !== ' ') {
        flush();
        out.push({ t: 'em', children: inner(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (c === 'h' && src.startsWith('https://', i) && (i === 0 || /[\s(]/.test(src[i - 1]!))) {
      const m = /^https:\/\/[^\s<>"]*[^\s<>".,:;!?')\]]/.exec(src.slice(i, i + 2000));
      if (m && isSafeHref(m[0])) {
        flush();
        out.push({ t: 'link', href: m[0], children: [{ t: 'text', text: m[0] }] });
        i += m[0].length;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}
