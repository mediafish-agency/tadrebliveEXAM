// Copied from ECMS Pro apps/web/src/app/shared/site-editor/markdown-toolbar.ts (commit 22554e87), unchanged.
/**
 * The Markdown editor's toolbar (@exam/shared MARKDOWN_TOOLBAR: bold, H2/H3, lists, quote, link, image from the
 * library, callout): each action rewrites the text around the selection and answers the new selection. Content stays
 * plain Markdown (markdown-it with html:false renders it; a callout is a blockquote whose first line is `[!info]`,
 * `[!tip]` or `[!warning]`), so a later rich editor can take over the same data. Pure; markdown-toolbar.spec.ts.
 */
import { isAllowedImageSrc, type CalloutKind, type MarkdownToolbarAction } from '@exam/shared';

export interface TextEdit {
  text: string;
  /** the selection after the edit */
  start: number;
  end: number;
}

export interface ToolbarArgs {
  /** link: the target (already checked by the link picker) */
  href?: string;
  /** image: an uploaded file's path (`/files/…`) and its alt text */
  src?: string;
  alt?: string;
  /** callout: its kind (info by default) */
  callout?: CalloutKind;
}

/** The [start, end) of the whole lines the selection touches (a selection ending at a line start leaves that line out). */
function lineRange(text: string, start: number, end: number): [number, number] {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const nl = text.indexOf('\n', last);
  return [from, nl === -1 ? text.length : nl];
}

function mapLines(text: string, start: number, end: number, fn: (lines: string[]) => string[]): TextEdit {
  const [from, to] = lineRange(text, start, end);
  const lines = text.slice(from, to).split('\n');
  const out = fn(lines).join('\n');
  return { text: text.slice(0, from) + out + text.slice(to), start: from, end: from + out.length };
}

const HEADING_RE = /^#{1,6}\s+/;
const BULLET_RE = /^[-*+]\s+/;
const ORDERED_RE = /^\d+[.)]\s+/;
const QUOTE_RE = /^>\s?/;

function heading(level: 2 | 3) {
  const mark = `${'#'.repeat(level)} `;
  return (lines: string[]) => {
    const all = lines.every((l) => l.startsWith(mark));
    return lines.map((l) => (all ? l.slice(mark.length) : mark + l.replace(HEADING_RE, '')));
  };
}

function prefixToggle(re: RegExp, make: (i: number) => string) {
  return (lines: string[]) => {
    const content = lines.filter((l) => l.trim());
    const all = content.length > 0 && content.every((l) => re.test(l));
    let n = 0;
    return lines.map((l) => {
      if (all) return l.replace(re, '');
      if (!l.trim() && lines.length > 1) return l;
      return make(n++) + l.replace(BULLET_RE, '').replace(ORDERED_RE, '').replace(QUOTE_RE, '');
    });
  };
}

/** Text on its own paragraph: a blank line before and after unless at the very start / end. */
function insertBlock(text: string, start: number, end: number, block: string): TextEdit {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after ? '' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const out = before + lead + block + trail + after;
  const at = before.length + lead.length;
  return { text: out, start: at, end: at + block.length };
}

/** Apply one toolbar action to `text` with the selection [start, end). An action missing its argument changes nothing. */
export function applyMarkdown(action: MarkdownToolbarAction, text: string, start: number, end: number, args: ToolbarArgs = {}): TextEdit {
  const s = Math.max(0, Math.min(start, end, text.length));
  const e = Math.max(s, Math.min(Math.max(start, end), text.length));
  const selected = text.slice(s, e);
  switch (action) {
    case 'bold': {
      // toggle off when the selection is already wrapped (inside or including the markers)
      if (text.slice(s - 2, s) === '**' && text.slice(e, e + 2) === '**') {
        return { text: text.slice(0, s - 2) + selected + text.slice(e + 2), start: s - 2, end: e - 2 };
      }
      if (selected.length >= 4 && selected.startsWith('**') && selected.endsWith('**')) {
        const inner = selected.slice(2, -2);
        return { text: text.slice(0, s) + inner + text.slice(e), start: s, end: s + inner.length };
      }
      return { text: `${text.slice(0, s)}**${selected}**${text.slice(e)}`, start: s + 2, end: e + 2 };
    }
    case 'h2': return mapLines(text, s, e, heading(2));
    case 'h3': return mapLines(text, s, e, heading(3));
    case 'bulletList': return mapLines(text, s, e, prefixToggle(BULLET_RE, () => '- '));
    case 'orderedList': return mapLines(text, s, e, prefixToggle(ORDERED_RE, (i) => `${i + 1}. `));
    case 'quote': return mapLines(text, s, e, prefixToggle(QUOTE_RE, () => '> '));
    case 'link': {
      const href = args.href?.trim();
      if (!href) return { text, start: s, end: e };
      const label = (selected || href).replace(/[[\]]/g, '');
      const target = href.replace(/[()\s]/g, (c) => (c === '(' ? '%28' : c === ')' ? '%29' : '%20'));
      const md = `[${label}](${target})`;
      return { text: text.slice(0, s) + md + text.slice(e), start: s + 1, end: s + 1 + label.length };
    }
    case 'image': {
      if (!args.src || !isAllowedImageSrc(args.src)) return { text, start: s, end: e };
      const alt = (args.alt ?? '').replace(/[[\]\n]/g, ' ').trim();
      return insertBlock(text, s, e, `![${alt}](${args.src})`);
    }
    case 'callout': {
      const kind = args.callout ?? 'info';
      const body = selected.trim() ? selected.split('\n').map((l) => `> ${l.replace(QUOTE_RE, '')}`).join('\n') : '> ';
      const block = `> [!${kind}]\n${body}`;
      const edit = insertBlock(text, s, e, block);
      // put the caret on the callout's text
      return selected.trim() ? edit : { ...edit, start: edit.end, end: edit.end };
    }
  }
}
