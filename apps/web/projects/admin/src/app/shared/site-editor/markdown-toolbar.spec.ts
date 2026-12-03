// Copied from ECMS Pro apps/web/src/app/shared/site-editor/markdown-toolbar.spec.ts (commit 22554e87), unchanged.
import { describe, expect, it } from 'vitest';
import { MARKDOWN_TOOLBAR } from '@exam/shared';
import { applyMarkdown } from './markdown-toolbar';

const sel = (text: string) => {
  // «[» and «]» mark the selection in the test text
  const start = text.indexOf('[');
  const end = text.indexOf(']') - 1;
  return { text: text.replace('[', '').replace(']', ''), start, end };
};
const run = (action: Parameters<typeof applyMarkdown>[0], marked: string, args = {}) => {
  const { text, start, end } = sel(marked);
  const r = applyMarkdown(action, text, start, end, args);
  return `${r.text.slice(0, r.start)}[${r.text.slice(r.start, r.end)}]${r.text.slice(r.end)}`;
};

describe('Markdown toolbar', () => {
  it('covers every action of the shared toolbar', () => {
    for (const a of MARKDOWN_TOOLBAR) expect(() => applyMarkdown(a, 'x', 0, 1, { href: '/x', src: '/files/a.webp' })).not.toThrow();
  });

  it('bold wraps and toggles back', () => {
    expect(run('bold', 'أهلا [بك] هنا')).toBe('أهلا **[بك]** هنا');
    expect(run('bold', 'أهلا **[بك]** هنا')).toBe('أهلا [بك] هنا');
    expect(run('bold', 'أهلا [**بك**] هنا')).toBe('أهلا [بك] هنا');
    expect(run('bold', 'x[]y')).toBe('x**[]**y');
  });

  it('headings replace the line\'s heading and toggle', () => {
    expect(run('h2', 'one\nt[w]o\nthree')).toBe('one\n[## two]\nthree');
    expect(run('h3', '## t[w]o')).toBe('[### two]');
    expect(run('h2', '## t[w]o')).toBe('[two]');
  });

  it('lists and quotes prefix every selected line and toggle', () => {
    expect(run('bulletList', '[a\nb]')).toBe('[- a\n- b]');
    expect(run('bulletList', '[- a\n- b]')).toBe('[a\nb]');
    expect(run('orderedList', '[a\n- b\nc]')).toBe('[1. a\n2. b\n3. c]');
    expect(run('quote', 'x\n[y]')).toBe('x\n[> y]');
    // a selection ending at the start of the next line leaves that line alone
    expect(run('bulletList', '[a\n]b')).toBe('[- a]\nb');
  });

  it('link uses the selection as the label, needs a target, escapes parentheses and spaces', () => {
    expect(run('link', 'see [pricing] now', { href: '/pricing' })).toBe('see [[pricing]](/pricing) now');
    expect(run('link', 'x[]', { href: 'https://e.com/a b(c)' })).toBe('x[[https://e.com/a b(c)]](https://e.com/a%20b%28c%29)');
    expect(run('link', 'x [y]', {})).toBe('x [y]');
  });

  it('image: only uploaded files, on its own paragraph', () => {
    expect(run('image', 'a[]b', { src: '/files/p/ab/x-640.webp', alt: 'لقطة [1]' })).toBe('a\n\n[![لقطة  1](/files/p/ab/x-640.webp)]\n\nb');
    expect(run('image', 'a[]', { src: 'https://evil.example/x.png' })).toBe('a[]');
    expect(run('image', '[]', { src: '/files/../etc' })).toBe('[]');
  });

  it('callout: a [!kind] blockquote around the selection, or an empty one with the caret inside', () => {
    expect(run('callout', 'intro\n[note line]', { callout: 'warning' })).toBe('intro\n\n[> [!warning]\n> note line]');
    const r = applyMarkdown('callout', '', 0, 0);
    expect(r.text).toBe('> [!info]\n> ');
    expect(r.start).toBe(r.text.length);
  });
});
