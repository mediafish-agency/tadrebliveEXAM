// Copied from ECMS Pro apps/api/src/cms/schemas.ts (commit 22554e87), changed: no post schemas and no scheduled publish (left behind, 03 D10).
/**
 * Request validation of the CMS endpoints (@ecms/shared cms.ts DTOs), with the server-side page document check:
 * unknown block types are refused by name, the 40-section / 256 KB limits by their own codes, every section with the
 * block catalog's zod schema (site/blocks.ts). Drafts may be incomplete (publish checks completeness); they may never
 * be malformed.
 */
import { z } from 'zod';
import {
  CMS_LIMITS, CMS_PAGE_KINDS, CMS_SLUG_RE, PAGE_BLOCK_TYPES, emptySeo, jsonBytes, lText, parsePageDoc, siteSeoSchema,
  type SitePageDoc, type SiteSection,
} from '@exam/shared';
import { cmsError } from './errors.js';

export const cmsSlugSchema = z.string().trim().max(CMS_LIMITS.slugMax).regex(CMS_SLUG_RE, { message: 'cms_slug_invalid' });
export const pageTitleSchema = lText(120);
export const pageNavSchema = z.object({ header: z.boolean(), footer: z.boolean(), order: z.number().int().min(0).max(1000) });
export const pageLangsSchema = z.array(z.enum(['ar', 'en'])).min(1).max(2)
  .refine((l) => l.includes('ar') && new Set(l).size === l.length, { message: 'langs_invalid' });
export const legalVersionSchema = z.string().regex(/^[A-Za-z0-9._-]{1,20}$/).nullable();
/**
 * An instant as ISO 8601 with its offset (`2026-10-10T07:00:00.000Z`, what toISOString() sends): Date.parse alone also
 * takes '1', 'Oct 10' or a local time without an offset, and a typo would then publish at once instead of scheduling.
 */
export const isoTimeSchema = z.string().max(40)
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/, { message: 'invalid_date' })
  .refine((s) => !Number.isNaN(Date.parse(s)), { message: 'invalid_date' });

export const createPageSchema = z.object({
  slug: cmsSlugSchema,
  kind: z.enum(CMS_PAGE_KINDS),
  title: pageTitleSchema.refine((t) => t.ar.trim() !== '', { message: 'required', path: ['ar'] }),
});
export type CreatePageInput = z.infer<typeof createPageSchema>;

/** PUT pageDraft: `draft` is checked by validatePageDoc (precise error codes), the rest here. */
export const savePageDraftSchema = z.object({
  draft: z.unknown(),
  title: pageTitleSchema.optional(),
  nav: pageNavSchema.optional(),
  langs: pageLangsSchema.optional(),
  slug: cmsSlugSchema.optional(),
  legalVersion: legalVersionSchema.optional(),
});
export type SavePageDraftInput = z.infer<typeof savePageDraftSchema>;

export const publishSchema = z.object({
  note: z.string().trim().max(300).nullable().optional(),
  draftRev: z.number().int().min(0),
});
export type PublishInput = z.infer<typeof publishSchema>;

/** POST globalPublish: only the revision (a global has no schedule). */
export const publishGlobalSchema = z.object({ draftRev: z.number().int().min(0) });

interface ZodIssueLike {
  path: PropertyKey[];
  message: string;
  code: string;
}
const issuesOf = (issues: readonly ZodIssueLike[]) =>
  issues.slice(0, 50).map((i) => ({ path: i.path.map(String).join('.'), code: i.code === 'custom' ? i.message : i.code }));

/**
 * A page document from a request (draft save), validated: 422 cms_unknown_block names the first unknown block type,
 * 413 cms_doc_too_large the size, 422 cms_invalid_section every other schema problem (`details.issues`, dotted paths
 * such as `sections.3.data.items.0.href`). Returns the parsed document (defaults of newer fields filled in).
 */
export function validatePageDoc(raw: unknown): SitePageDoc {
  const doc = (raw ?? {}) as { sections?: unknown; seo?: unknown };
  if (typeof raw !== 'object' || raw === null || !Array.isArray(doc.sections)) {
    throw cmsError('cms_invalid_section', { issues: [{ path: 'sections', code: 'invalid_type' }] });
  }
  if (jsonBytes(raw) > CMS_LIMITS.maxDocBytes) throw cmsError('cms_doc_too_large', { maxBytes: CMS_LIMITS.maxDocBytes });
  if (doc.sections.length > CMS_LIMITS.maxSections) {
    throw cmsError('cms_invalid_section', { issues: [{ path: 'sections', code: 'too_big' }], maxSections: CMS_LIMITS.maxSections });
  }
  doc.sections.forEach((s, index) => {
    const type = (s as { type?: unknown } | null)?.type;
    if (!(PAGE_BLOCK_TYPES as readonly unknown[]).includes(type)) {
      throw cmsError('cms_unknown_block', { index, type: typeof type === 'string' ? type.slice(0, 40) : null });
    }
  });
  const r = parsePageDoc({ sections: doc.sections, seo: doc.seo ?? emptySeo() });
  if (r.success) return r.data;
  if (r.error.issues.some((i) => i.message === 'cms_doc_too_large')) throw cmsError('cms_doc_too_large', { maxBytes: CMS_LIMITS.maxDocBytes });
  throw cmsError('cms_invalid_section', { issues: issuesOf(r.error.issues) });
}

/**
 * A stored document as the renderer / editor gets it: the parsed one, or — when a stored row no longer parses (a later
 * catalog change) — its sections as they are (the preview flags them, publish refuses them).
 */
export function storedPageDoc(raw: unknown): { doc: SitePageDoc; valid: boolean } {
  const { _meta: _ignored, ...rest } = (raw ?? {}) as Record<string, unknown>;
  const r = parsePageDoc(rest);
  if (r.success) return { doc: r.data, valid: true };
  const sections = Array.isArray(rest['sections']) ? (rest['sections'] as SiteSection[]) : [];
  const seo = siteSeoSchema.safeParse(rest['seo']);
  return { doc: { sections, seo: seo.success ? seo.data : emptySeo() }, valid: false };
}
