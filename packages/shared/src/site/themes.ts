// Copied from ECMS Pro packages/shared/src/site/themes.ts (commit 22554e87), unchanged.
/**
 * Theme tokens of the public sites (docs/SAAS-DESIGN.md §5.2 "Signal Pro", §6 themes). Token values are validated as
 * hex colors and enums only (site-kit/themes.ts turns them into CSS custom properties; nothing free-form reaches CSS),
 * and every text / background pair must meet WCAG AA contrast. Center themes and the center token editor are Phase 3;
 * the staff app keeps its fixed identity (core/theme/brands.ts).
 */
import { z } from 'zod';
import type { L } from '../i18n.js';

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const hexColorSchema = z.string().regex(HEX_COLOR_RE);

export const SITE_THEME_KEYS = ['signal', 'academic', 'fresh', 'minimal'] as const;
export type SiteThemeKey = (typeof SITE_THEME_KEYS)[number];

/** Self-hosted font pairs (woff2 subsets, OFL). */
export const SITE_FONT_PAIRS = ['rubik', 'ibm-plex-sans-arabic', 'tajawal'] as const;
export type SiteFontPair = (typeof SITE_FONT_PAIRS)[number];

export const SITE_RADII = ['none', 's', 'm', 'l', 'pill'] as const;
export type SiteRadius = (typeof SITE_RADII)[number];

/** What a center (Phase 3) may choose; the rest of the palette comes from the theme. */
export const siteThemeChoiceSchema = z.object({
  primary: hexColorSchema,
  accent: hexColorSchema,
  radius: z.enum(SITE_RADII),
  fontPair: z.enum(SITE_FONT_PAIRS),
});
export type SiteThemeChoice = z.infer<typeof siteThemeChoiceSchema>;

/** The full token set a theme renders with (`--s-*` custom properties). `onPrimary` is computed (onColorFor). */
export interface SiteThemeTokens extends SiteThemeChoice {
  surface: string;
  surface2: string;
  ink: string;
  muted: string;
}

/** "Signal Pro" (the platform site): tadreb.live charcoal and red; red only for one primary CTA per section. */
export const SIGNAL_PRO_COLORS = { charcoal: '#444444', ink: '#2B2B2B', red: '#DC0022', surface: '#FFFFFF', surface2: '#F5F5F4', muted: '#6B6B6B' } as const;

export const SITE_THEMES: Record<SiteThemeKey, { label: L; tokens: SiteThemeTokens }> = {
  signal: {
    label: { ar: 'إشارة', en: 'Signal' },
    tokens: { primary: '#DC0022', accent: '#444444', radius: 'm', fontPair: 'rubik', surface: '#FFFFFF', surface2: '#F5F5F4', ink: '#2B2B2B', muted: '#6B6B6B' },
  },
  academic: {
    label: { ar: 'أكاديمي', en: 'Academic' },
    tokens: { primary: '#1F3A68', accent: '#B8892D', radius: 's', fontPair: 'ibm-plex-sans-arabic', surface: '#FFFFFF', surface2: '#F4F6FA', ink: '#1B2233', muted: '#5D6576' },
  },
  fresh: {
    label: { ar: 'نضارة', en: 'Fresh' },
    tokens: { primary: '#0F766E', accent: '#E8634A', radius: 'l', fontPair: 'tajawal', surface: '#FFFFFF', surface2: '#F1F8F7', ink: '#17302D', muted: '#58706D' },
  },
  minimal: {
    label: { ar: 'هادئ', en: 'Minimal' },
    tokens: { primary: '#222222', accent: '#2563EB', radius: 'none', fontPair: 'rubik', surface: '#FFFFFF', surface2: '#F6F6F6', ink: '#1A1A1A', muted: '#666666' },
  },
};

/** WCAG 2.x relative luminance of a #rrggbb color. */
export function relativeLuminance(hex: string): number {
  if (!HEX_COLOR_RE.test(hex)) throw new Error(`invalid color '${hex}'`);
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/** WCAG contrast ratio of two colors (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** AA: 4.5 for body text, 3 for large text (≥ 24 px, or 18.66 px bold) and UI components. */
export const meetsAA = (fg: string, bg: string, large = false): boolean => contrastRatio(fg, bg) >= (large ? 3 : 4.5);

/** The text color on a background: white or the theme ink, whichever contrasts more. */
export function onColorFor(bg: string, ink = SIGNAL_PRO_COLORS.ink): string {
  return contrastRatio('#FFFFFF', bg) >= contrastRatio(ink, bg) ? '#FFFFFF' : ink;
}
