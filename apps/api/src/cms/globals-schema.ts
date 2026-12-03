// Copied from ECMS Pro apps/api/src/cms/globals-schema.ts (commit 22554e87), changed: no signup_texts (the ECMS signup wizard is not copied).
/**
 * Server-side schemas of the CMS globals (`cms_globals`, @exam/shared cms.ts NavGlobal, FooterGlobal, SeoDefaultsGlobal,
 * AnnouncementGlobal, ConsentTextsGlobal, ContactGlobal, SocialGlobal), with their defaults and the
 * texts publish requires. Every text is an L capped per language; every link passes isSafeHref (social profiles: https
 * only); verification tags are the allowlisted names only. Unknown keys are dropped. Proposed for @ecms/shared (cms.ts)
 * so the editor (W2) validates with the same rules.
 */
import { z } from 'zod';
import {
  VERIFICATION_META_NAMES, VERIFICATION_VALUE_RE, isSafeHref, lText,
  type AnnouncementGlobal, type CmsGlobalKey, type ConsentTextsGlobal, type ContactGlobal, type FooterGlobal, type L, type NavGlobal,
  type SeoDefaultsGlobal, type SocialGlobal,
} from '@exam/shared';
import { isoTimeSchema } from './schemas.js';

const href = z.string().max(500).refine((h) => isSafeHref(h), { message: 'link_unsafe' });
const httpsUrl = z.string().max(500).refine((h) => isSafeHref(h) && h.startsWith('https://'), { message: 'link_unsafe' });
const emptyL = (): L => ({ ar: '', en: '' });

const leafLink = z.object({ label: lText(60), href, pageId: z.number().int().positive().nullable().optional() });
const navLink = leafLink.extend({ children: z.array(leafLink).max(12).optional() });

export const navGlobalSchema = z.object({
  items: z.array(navLink).max(12),
  cta: z.object({ label: lText(60), href }).nullable(),
});

export const footerGlobalSchema = z.object({
  columns: z.array(z.object({ title: lText(60), links: z.array(leafLink).max(12) })).max(6),
  legalLine: lText(200),
  poweredBy: z.boolean(),
});

export const seoDefaultsGlobalSchema = z.object({
  titleTemplate: lText(120),
  description: lText(300),
  ogImageMediaId: z.number().int().positive().nullable(),
  verification: z.partialRecord(z.enum(VERIFICATION_META_NAMES), z.string().regex(VERIFICATION_VALUE_RE)),
});

export const announcementGlobalSchema = z.object({
  enabled: z.boolean(),
  text: lText(160),
  link: z.object({ label: lText(60), href }).nullable(),
  startsAt: isoTimeSchema.nullable(),
  endsAt: isoTimeSchema.nullable(),
}).refine((a) => !a.startsAt || !a.endsAt || Date.parse(a.endsAt) > Date.parse(a.startsAt), { message: 'invalid_date', path: ['endsAt'] });

export const consentTextsGlobalSchema = z.object({
  version: z.number().int().min(1).max(999_999),
  title: lText(80),
  body: lText(600),
  acceptAll: lText(40),
  rejectAll: lText(40),
  customize: lText(40),
  save: lText(40),
  necessary: lText(80),
  analytics: lText(80),
  marketing: lText(80),
  settingsLink: lText(80),
});

export const contactGlobalSchema = z.object({
  phones: z.array(z.string().regex(/^\+?[0-9][0-9 -]{5,19}$/)).max(5),
  whatsapp: z.string().regex(/^\+?[0-9]{8,15}$/).nullable(),
  email: z.email().max(200).nullable(),
  address: lText(200),
  hours: lText(120),
});

export const socialGlobalSchema = z.object({
  facebook: httpsUrl.nullable(),
  instagram: httpsUrl.nullable(),
  youtube: httpsUrl.nullable(),
  linkedin: httpsUrl.nullable(),
  tiktok: httpsUrl.nullable(),
  x: httpsUrl.nullable(),
});

export const CMS_GLOBAL_SCHEMAS: { [K in CmsGlobalKey]: z.ZodType } = {
  nav: navGlobalSchema,
  footer: footerGlobalSchema,
  seo_defaults: seoDefaultsGlobalSchema,
  announcement: announcementGlobalSchema,
  consent_texts: consentTextsGlobalSchema,
  contact: contactGlobalSchema,
  social: socialGlobalSchema,
};

/** What a global holds before anyone saved it. */
export function defaultGlobal(key: CmsGlobalKey): unknown {
  switch (key) {
    case 'nav': return { items: [], cta: null } satisfies NavGlobal;
    case 'footer': return { columns: [], legalLine: emptyL(), poweredBy: true } satisfies FooterGlobal;
    case 'seo_defaults': return { titleTemplate: emptyL(), description: emptyL(), ogImageMediaId: null, verification: {} } satisfies SeoDefaultsGlobal;
    case 'announcement': return { enabled: false, text: emptyL(), link: null, startsAt: null, endsAt: null } satisfies AnnouncementGlobal;
    case 'consent_texts': return {
      version: 1, title: emptyL(), body: emptyL(), acceptAll: emptyL(), rejectAll: emptyL(), customize: emptyL(), save: emptyL(),
      necessary: emptyL(), analytics: emptyL(), marketing: emptyL(), settingsLink: emptyL(),
    } satisfies ConsentTextsGlobal;
    case 'contact': return { phones: [], whatsapp: null, email: null, address: emptyL(), hours: emptyL() } satisfies ContactGlobal;
    case 'social': return { facebook: null, instagram: null, youtube: null, linkedin: null, tiktok: null, x: null } satisfies SocialGlobal;
  }
}

/**
 * The texts publish requires in both languages (the marketing site is Arabic and English), as dotted paths; a list
 * (nav items, footer links) requires the text of each of its elements. Paths not listed may stay empty.
 */
export function requiredGlobalTexts(key: CmsGlobalKey, value: unknown): string[] {
  const v = value as Record<string, unknown>;
  const each = (list: unknown, prefix: string, field: string): string[] =>
    Array.isArray(list) ? list.map((_, i) => `${prefix}.${i}.${field}`) : [];
  switch (key) {
    case 'nav': {
      const items = (v['items'] as { children?: unknown[] }[] | undefined) ?? [];
      return [
        ...each(items, 'items', 'label'),
        ...items.flatMap((it, i) => each(it.children, `items.${i}.children`, 'label')),
        ...(v['cta'] ? ['cta.label'] : []),
      ];
    }
    case 'footer': {
      const cols = (v['columns'] as { links?: unknown[] }[] | undefined) ?? [];
      return [...each(cols, 'columns', 'title'), ...cols.flatMap((c, i) => each(c.links, `columns.${i}.links`, 'label'))];
    }
    case 'announcement':
      return v['enabled'] ? ['text', ...(v['link'] ? ['link.label'] : [])] : [];
    case 'consent_texts':
      return ['title', 'body', 'acceptAll', 'rejectAll', 'customize', 'save', 'necessary', 'analytics', 'marketing', 'settingsLink'];
    default:
      return [];
  }
}
