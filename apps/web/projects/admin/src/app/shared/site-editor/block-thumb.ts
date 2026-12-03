// Copied from ECMS Pro apps/web/src/app/shared/site-editor/block-thumb.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** One shape of a thumbnail (a 120 × 72 canvas): a bar, a box, a circle. */
interface Shape {
  k: 'r' | 'c';
  x: number;
  y: number;
  w: number;
  h: number;
  /** ink = headings, text = body lines, box = images / cards, accent = the one CTA, dark = a charcoal band, light = on dark */
  tone: 'ink' | 'text' | 'box' | 'accent' | 'dark' | 'light' | 'line';
  rx?: number;
}

const H = (x: number, y: number, w: number, tone: Shape['tone'] = 'ink'): Shape => ({ k: 'r', x, y, w, h: 5, tone, rx: 2 });
const T = (x: number, y: number, w: number, tone: Shape['tone'] = 'text'): Shape => ({ k: 'r', x, y, w, h: 3, tone, rx: 1.5 });
const B = (x: number, y: number, w: number, h: number, tone: Shape['tone'] = 'box', rx = 3): Shape => ({ k: 'r', x, y, w, h, tone, rx });
const O = (cx: number, cy: number, r: number, tone: Shape['tone'] = 'box'): Shape => ({ k: 'c', x: cx, y: cy, w: r, h: r, tone });
const CTA = (x: number, y: number, w = 22): Shape => B(x, y, w, 7, 'accent', 3.5);
const BTN = (x: number, y: number, w = 20): Shape => B(x, y, w, 7, 'line', 3.5);

/** Three equal cards across, each with an icon dot and two lines. */
const cards = (y: number, h: number, n = 3): Shape[] => {
  const gap = 4;
  const w = (104 - gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => {
    const x = 8 + i * (w + gap);
    return [B(x, y, w, h, 'box'), O(x + 6, y + 6, 3, 'ink'), T(x + 4, y + 13, w - 10, 'text'), T(x + 4, y + 18, w - 16, 'text')];
  }).flat();
};

/**
 * The schematic picture of a block layout in the «إضافة قسم» catalog and the «التصميم» tab: what goes where (title,
 * text, image, button, cards), not the real look. Mirrored in RTL like the pages themselves.
 */
export function thumbShapes(type: string, variant: string | null): Shape[] {
  switch (type) {
    case 'hero':
      if (variant === 'centered') return [H(25, 12, 70), T(30, 22, 60), T(36, 28, 48), CTA(36, 38), BTN(62, 38), B(20, 52, 80, 14, 'box')];
      if (variant === 'mockup') return [H(25, 8, 70), T(32, 17, 56), CTA(48, 24, 24), B(24, 36, 72, 32, 'dark', 4), B(29, 40, 62, 24, 'light', 2)];
      return [H(8, 14, 48), T(8, 24, 44), T(8, 30, 38), CTA(8, 40), BTN(34, 40), B(64, 10, 48, 52, 'box', 5), T(8, 56, 48, 'line')];
    case 'announcement':
      return [B(0, 30, 120, 12, 'dark', 0), T(30, 34.5, 60, 'light')];
    case 'feature-grid':
      if (variant === 'plain') return [H(30, 8, 60), ...[0, 1, 2].flatMap((i) => [O(14 + i * 36, 30, 4, 'ink'), T(8 + i * 36, 38, 26), T(8 + i * 36, 43, 20)]),
        ...[0, 1, 2].flatMap((i) => [O(14 + i * 36, 54, 4, 'ink'), T(8 + i * 36, 62, 26)])];
      return [H(30, 8, 60), T(36, 16, 48), ...cards(24, 40)];
    case 'feature-bento': {
      const dark = variant === 'contrast';
      const tile = dark ? 'light' : 'box';
      return [...(dark ? [B(0, 0, 120, 72, 'dark', 0)] : []), H(30, 6, 60, dark ? 'light' : 'ink'),
        B(8, 16, 62, 25, tile), B(74, 16, 38, 25, tile), B(8, 45, 38, 22, tile), B(50, 45, 62, 22, tile)];
    }
    case 'feature-rows':
      if (variant === 'pairs') return [H(30, 6, 60), ...[16, 34, 52].flatMap((y) => [B(8, y, 50, 14, 'line'), T(12, y + 5, 36), B(62, y, 50, 14, 'box'), T(66, y + 5, 40, 'ink')])];
      if (variant === 'stacked') return [H(30, 6, 60), B(20, 14, 80, 26, 'box'), H(20, 46, 50), T(20, 54, 76), T(20, 60, 60)];
      return [H(30, 6, 60), H(8, 18, 40), T(8, 26, 44), T(8, 31, 36), B(62, 14, 50, 24, 'box'), B(8, 42, 50, 24, 'box'), H(64, 46, 40), T(64, 54, 44), T(64, 59, 36)];
    case 'product-tour':
      return [H(30, 6, 60), B(14, 16, 20, 6, 'ink', 3), B(37, 16, 20, 6, 'line', 3), B(60, 16, 20, 6, 'line', 3), B(83, 16, 20, 6, 'line', 3),
        H(8, 32, 36), T(8, 40, 40), T(8, 46, 34), B(56, 28, 56, 38, 'box', 4)];
    case 'steps':
      if (variant === 'column') return [H(30, 6, 60), ...[18, 36, 54].flatMap((y, i) => [O(16, y + 4, 5, i === 0 ? 'ink' : 'box'), H(28, y, 40), T(28, y + 8, 70)])];
      return [H(30, 8, 60), ...[0, 1, 2].flatMap((i) => [O(24 + i * 36, 32, 6, i === 0 ? 'ink' : 'box'), T(12 + i * 36, 44, 24, 'ink'), T(10 + i * 36, 50, 28)]), T(32, 31.5, 56, 'line')];
    case 'rich-text':
      if (variant === 'wide') return [H(8, 10, 70), ...[20, 26, 32, 38, 48, 54, 60].map((y, i) => T(8, y, i % 3 === 2 ? 70 : 104))];
      return [H(26, 10, 50), ...[20, 26, 32, 38, 48, 54, 60].map((y, i) => T(26, y, i % 3 === 2 ? 46 : 68))];
    case 'image':
      return [B(14, 8, 92, 48, 'box', 4), T(30, 62, 60)];
    case 'video':
      return [B(14, 8, 92, 52, 'dark', 4), O(60, 34, 9, 'accent'), T(30, 64, 60)];
    case 'comparison':
      return [H(30, 6, 60), B(8, 16, 104, 52, 'line', 3), B(62, 16, 25, 52, 'box', 0),
        ...[24, 34, 44, 54].flatMap((y) => [T(12, y, 40), O(74, y + 1.5, 2.5, 'ink'), O(100, y + 1.5, 2.5, 'text')])];
    case 'mock-screen':
      return [H(30, 6, 60), B(38, 14, 44, 54, 'dark', 6), B(41, 19, 38, 44, 'light', 2), T(45, 24, 26), T(45, 30, 30), T(45, 36, 22)];
    case 'logo-strip':
      return [T(36, 18, 48, 'ink'), ...[0, 1, 2, 3, 4].map((i) => B(8 + i * 21, 32, 17, 10, 'box', 2))];
    case 'stats': {
      if (variant === 'facts') return [...[0, 1, 2].flatMap((i) => [H(8 + i * 36, 26, 26), T(8 + i * 36, 35, 30), T(8 + i * 36, 40, 22)])];
      const dark = variant === 'contrast';
      return [...(dark ? [B(0, 0, 120, 72, 'dark', 0)] : []), H(30, 12, 60, dark ? 'light' : 'ink'),
        ...[0, 1, 2, 3].flatMap((i) => [B(10 + i * 26, 30, 18, 9, dark ? 'light' : 'ink', 2), T(9 + i * 26, 44, 20, dark ? 'light' : 'text')])];
    }
    case 'testimonials':
      if (variant === 'carousel') return [H(30, 6, 60), B(24, 16, 72, 40, 'box', 4), T(32, 26, 56), T(32, 32, 48), O(36, 46, 4, 'ink'), T(44, 45, 30),
        O(54, 63, 2, 'ink'), O(60, 63, 2, 'text'), O(66, 63, 2, 'text')];
      return [H(30, 6, 60), ...cards(18, 46)];
    case 'cta-band': {
      const tone = variant === 'contrast' ? 'dark' : variant === 'light' ? 'box' : 'accent';
      const on = tone === 'box' ? 'ink' : 'light';
      return [B(6, 14, 108, 44, tone, 6), H(24, 24, 72, on), T(30, 33, 60, on), B(34, 42, 24, 7, tone === 'accent' ? 'light' : 'accent', 3.5), B(62, 42, 24, 7, 'line', 3.5)];
    }
    case 'lead-form':
      if (variant === 'split') return [H(8, 16, 44), T(8, 25, 46), T(8, 31, 38), B(62, 10, 50, 54, 'box', 4), B(67, 16, 40, 7, 'light', 2), B(67, 27, 40, 7, 'light', 2), CTA(67, 52, 40)];
      return [H(30, 8, 60), B(28, 18, 64, 50, 'box', 4), B(34, 24, 52, 7, 'light', 2), B(34, 35, 52, 7, 'light', 2), CTA(34, 56, 52)];
    case 'pricing':
      if (variant === 'payments') return [H(30, 12, 60), T(36, 21, 48), ...[0, 1, 2, 3].map((i) => B(10 + i * 26, 32, 22, 10, 'line', 5)), T(30, 52, 60)];
      if (variant === 'teaser') return [B(8, 10, 46, 54, 'box', 5), H(14, 18, 24), H(14, 28, 30, 'ink'), CTA(14, 50, 34), ...[16, 26, 36, 46].flatMap((y) => [O(64, y + 1.5, 2, 'ink'), T(70, y, 40)])];
      return [H(30, 6, 60), B(46, 15, 28, 8, 'line', 4), B(14, 28, 44, 40, 'box', 4), B(62, 28, 44, 40, 'box', 4), H(20, 36, 20), CTA(20, 56, 32), H(68, 36, 20), BTN(68, 56, 32)];
    case 'faq':
      if (variant === 'two-columns') return [H(30, 6, 60), ...[18, 30, 42, 54].flatMap((y) => [B(8, y, 50, 9, 'line', 2), B(62, y, 50, 9, 'line', 2)])];
      return [H(30, 6, 60), ...[18, 30, 42, 54].flatMap((y) => [B(16, y, 88, 9, 'line', 2), T(20, y + 3, 50, 'ink')])];
    case 'blog-latest':
      if (variant === 'list') return [H(8, 8, 50), ...[20, 36, 52].flatMap((y) => [B(8, y, 22, 13, 'box', 2), H(34, y + 1, 50), T(34, y + 9, 70)])];
      return [H(8, 8, 50), ...[0, 1, 2].flatMap((i) => [B(8 + i * 36, 18, 32, 22, 'box', 3), T(8 + i * 36, 44, 28, 'ink'), T(8 + i * 36, 50, 22)])];
    case 'help-search':
      return [H(30, 14, 60), B(16, 26, 88, 11, 'line', 5.5), O(24, 31.5, 2.5, 'ink'), ...[0, 1, 2].map((i) => B(16 + i * 30, 46, 26, 14, 'box', 3))];
    default:
      return [B(8, 8, 104, 56, 'box', 4)];
  }
}

@Component({
  selector: 'ecms-block-thumb',
  template: `
    <svg viewBox="0 0 120 72" class="thumb rtl-flip" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="120" height="72" class="bg" rx="4" />
      @for (s of shapes(); track $index) {
        @if (s.k === 'c') { <circle [attr.cx]="s.x" [attr.cy]="s.y" [attr.r]="s.w" [attr.class]="s.tone" /> }
        @else { <rect [attr.x]="s.x" [attr.y]="s.y" [attr.width]="s.w" [attr.height]="s.h" [attr.rx]="s.rx ?? 0" [attr.class]="s.tone" /> }
      }
    </svg>
  `,
  styles: `
    :host { display: block; }
    .thumb { display: block; inline-size: 100%; block-size: auto; }
    .bg { fill: var(--ecms-surface); stroke: var(--ecms-border); stroke-width: 1; }
    .ink { fill: var(--ecms-ink); }
    .text { fill: var(--ecms-border-strong); }
    .box { fill: var(--ecms-surface-3); }
    .accent { fill: var(--ecms-signal); }
    .dark { fill: var(--ecms-ink); }
    .light { fill: var(--ecms-surface); opacity: .9; }
    .line { fill: none; stroke: var(--ecms-border-strong); stroke-width: 1; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockThumb {
  readonly type = input.required<string>();
  readonly variant = input<string | null>(null);
  protected readonly shapes = computed(() => thumbShapes(this.type(), this.variant()));
}
