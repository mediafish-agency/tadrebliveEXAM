// Copied from ECMS Pro apps/api/src/cms/markdown.ts (commit 22554e87), unchanged.
/**
 * The link and image targets of a Markdown text (post bodies, the `rich-text` block, FAQ answers), for the publish
 * check of docs/SAAS-DESIGN.md §5.3 "Security": links must pass isSafeHref, images must be uploaded files
 * (isAllowedImageSrc). The renderer uses markdown-it with `html: false` (MARKDOWN_OPTIONS), so raw HTML is never a
 * concern here; what matters is every destination markdown-it would turn into an `href` / `src`:
 *  - inline links and images `[t](dest "title")`, `![a](dest)`, `<dest>` in angle brackets;
 *  - reference definitions `[id]: dest` (an image reference `![a][id]` / `![id]` makes its definition an image);
 *  - autolinks `<scheme:…>` / `<a@b.c>`;
 *  - linkify: bare `http://` / `https://` / `ftp://` / protocol-relative `//host` / `www.` URLs (MARKDOWN_OPTIONS.linkify;
 *    linkify-it's fuzzy bare domains such as `example.com` are the renderer's to turn off: fuzzyLink false).
 * Code spans and fenced code blocks are skipped (markdown-it renders them as text). The extraction errs on the side of
 * finding more: a false find only asks the editor to fix a link.
 *
 * markdown-it is not a dependency (decision: docs/CONTRACTS.md «Phase 1 integration» — site-kit/richtext.ts emulates
 * it); if it ever becomes one, the renderer's own token stream can replace this scanner without changing callers.
 */

export interface MarkdownRef {
  kind: 'link' | 'image';
  target: string;
}

/** Fenced code blocks (``` / ~~~, up to 3 spaces of indent) and inline code spans, replaced by spaces. */
function withoutCode(md: string): string {
  const lines = md.split('\n');
  let fence: string | null = null;
  const kept = lines.map((line) => {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && /^ {0,3}(`{3,}|~{3,})\s*$/.test(line)) fence = null;
      return '';
    }
    if (m && !(m[1]![0] === '`' && line.slice(line.indexOf('`') + m[1]!.length).includes('`'))) {
      fence = m[1]!;
      return '';
    }
    return line;
  });
  // inline code: a run of N backticks up to the next run of exactly N backticks
  return kept.join('\n').replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (s) => ' '.repeat(s.length));
}

/** The destination after `](` at `at`: `<…>` or a run without spaces and with balanced parentheses. */
function destinationAt(text: string, at: number): string {
  let i = at;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) i++;
  if (text[i] === '<') {
    const end = text.indexOf('>', i + 1);
    return end < 0 ? text.slice(i + 1).split('\n')[0]! : text.slice(i + 1, end);
  }
  let depth = 0;
  let j = i;
  for (; j < text.length; j++) {
    const ch = text[j]!;
    if (ch === '\\' && j + 1 < text.length) {
      j++;
      continue;
    }
    if (/\s/.test(ch)) break;
    if (ch === '(') depth++;
    if (ch === ')') {
      if (depth === 0) break;
      depth--;
    }
  }
  return text.slice(i, j);
}

/** Whether the `[` that closes at `close` (the index of `]`) is preceded by `!` (an image). */
function opensImage(text: string, close: number): boolean {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const ch = text[i];
    if (ch === ']' && text[i - 1] !== '\\') depth++;
    else if (ch === '[' && text[i - 1] !== '\\') {
      depth--;
      if (depth === 0) return text[i - 1] === '!';
    }
  }
  return false;
}

const normLabel = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
/** Backslash escapes as markdown-it resolves them in a destination (`\(` → `(`). */
const unescape = (s: string): string => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

/** Every link and image target in `md` (see the module comment). */
export function markdownRefs(md: string): MarkdownRef[] {
  const text = withoutCode(md);
  const out: MarkdownRef[] = [];

  // inline links / images
  for (let at = text.indexOf(']('); at >= 0; at = text.indexOf('](', at + 2)) {
    const target = unescape(destinationAt(text, at + 2));
    out.push({ kind: opensImage(text, at) ? 'image' : 'link', target });
  }

  // reference definitions, and which labels images use
  const imageLabels = new Set<string>();
  for (const m of text.matchAll(/!\[([^\]]*)\](?:\[([^\]]*)\])?(?!\()/g)) imageLabels.add(normLabel(m[2] || m[1] || ''));
  const definitions = /^ {0,3}\[([^\]\n]+)\]:[ \t]*\n?[ \t]*(<[^>\n]*>|\S+)/gm;
  for (const m of text.matchAll(definitions)) {
    const raw = m[2]!;
    const target = unescape(raw.startsWith('<') ? raw.slice(1, -1) : raw);
    out.push({ kind: imageLabels.has(normLabel(m[1]!)) ? 'image' : 'link', target });
  }

  // autolinks and linkify: in the text (a definition is not text; a '](' destination found again is harmless)
  const body = text.replace(definitions, '');
  for (const m of body.matchAll(/<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s]*)>/g)) out.push({ kind: 'link', target: m[1]! });
  for (const m of body.matchAll(/<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/g)) out.push({ kind: 'link', target: `mailto:${m[1]}` });
  for (const m of body.matchAll(/(^|[^\w/(<:])((?:https?:\/\/|ftp:\/\/|\/\/|www\.)[^\s<>()]+)/gi)) {
    const url = m[2]!.replace(/[.,;:!?'"*_~]+$/, '');
    if (url.startsWith('//') && !/^\/\/[a-z0-9-]+\.[a-z0-9.-]/i.test(url)) continue; // '//' not followed by a host
    out.push({ kind: 'link', target: url.toLowerCase().startsWith('www.') ? `http://${url}` : url });
  }
  return out;
}
