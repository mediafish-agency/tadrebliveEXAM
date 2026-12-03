/**
 * BFF tables (03-architecture §5). Only what a shipped route uses: `session`, the admin site's accounts, sessions and
 * audit (M3, 03 D6), the course offer (D4) and the website's content (D10, tables of ECMS Pro platform.schema.ts);
 * idempotency_key (M4), attribution and tracking_outbox (M6) and audit (M2) are
 * added by the milestone that first writes them.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { CmsGlobalKey, CmsMediaMime, CmsMediaSource, CmsMediaVariant, CmsPageKind, CmsPageNav, CmsPageStatus, L, SitePageDoc } from '@exam/shared';

export const session = pgTable('session', {
  /** sha256 (hex) of the cookie value: a database leak gives no live cookie */
  idHash: text().primaryKey(),
  /** from core_webservice_get_site_info at login, never from the browser; null before login (registration) */
  moodleUserId: integer(),
  /** sealed (secret-box, sessionAad) */
  moodleToken: text(),
  /** the Odoo device token, sealed */
  deviceToken: text(),
  lang: text().notNull().default('ar'),
  /** small per-session state (registration token, quiz preflight); never a password */
  data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  ipHash: text(),
}, (t) => [index('session_last_seen_idx').on(t.lastSeenAt)]);

export type SessionRow = typeof session.$inferSelect;

/** Staff of admin.exam.tadreb.live (03 D6). Created and reset only by the server command (cli/admin.ts). */
export const adminUser = pgTable('admin_user', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  /** lower case */
  email: text().notNull().unique(),
  /** admin/password.ts (scrypt$…) */
  passwordHash: text().notNull(),
  /** the sealed TOTP state (admin/totp.ts); its AAD holds the id, so it is written right after the insert */
  totpSealed: text(),
  disabled: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp({ withTimezone: true }),
});

/** Admin sessions: like `session`, but its own cookie on the admin host only, and shorter lives (05 §3). */
export const adminSession = pgTable('admin_session', {
  /** sha256 (hex) of the cookie value */
  idHash: text().primaryKey(),
  adminId: integer().notNull().references(() => adminUser.id, { onDelete: 'cascade' }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  ipHash: text(),
}, (t) => [index('admin_session_admin_idx').on(t.adminId), index('admin_session_last_seen_idx').on(t.lastSeenAt)]);

/** Every admin login (and failure), logout, account change, publish and course change (03 D6). */
export const adminAudit = pgTable('admin_audit', {
  id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  /** null: a failed login for an unknown email, or the server command */
  adminId: integer().references(() => adminUser.id, { onDelete: 'set null' }),
  action: text().notNull(),
  detail: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  ipHash: text(),
}, (t) => [index('admin_audit_at_idx').on(t.at)]);

export type AdminUserRow = typeof adminUser.$inferSelect;

/** {ar, en} text; Arabic is the site's default (03 D10) */
export interface Bilingual {
  ar: string;
  en: string;
}

/**
 * The courses chosen for the website (03 D4), keyed by the Moodle course id. Names of record, prices and groups are
 * never stored: they are read live from Odoo (`get_web_catalog`). An empty title falls back to the Odoo name.
 */
export const webCourse = pgTable('web_course', {
  moodleCourseId: integer().primaryKey(),
  published: boolean().notNull().default(false),
  sequence: integer().notNull().default(0),
  /** the course page's address: /courses/<slug> */
  slug: text().notNull().unique(),
  title: jsonb().$type<Bilingual>().notNull().default({ ar: '', en: '' }),
  summary: jsonb().$type<Bilingual>().notNull().default({ ar: '', en: '' }),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedBy: integer().references(() => adminUser.id, { onDelete: 'set null' }),
});

export type WebCourseRow = typeof webCourse.$inferSelect;

/* ------------------------------------------------------------------ website content (03 D10) */
// Tables of ECMS Pro apps/api/src/db/platform.schema.ts (commit 22554e87), changed: exam page kinds and global keys,
// admin columns reference admin_user, no posts / categories / redirects.

const ts = () => timestamp({ withTimezone: true });
const emptyL = { ar: '', en: '' };

/** The site's pages. `draft` ({sections, seo}) is capped at 256 KB of JSON; `published_version_id` points at an immutable version. */
export const cmsPages = pgTable('cms_pages', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  slug: text().notNull().unique(),
  kind: text().$type<CmsPageKind>().notNull(),
  title: jsonb().$type<L>().notNull(),
  nav: jsonb().$type<CmsPageNav>().notNull().default(sql`'{"header":false,"footer":false,"order":0}'::jsonb`),
  langs: text().array().notNull().default(sql`'{ar,en}'::text[]`),
  draft: jsonb().$type<SitePageDoc>().notNull().default(sql`'{"sections":[],"seo":{"title":{"ar":"","en":""},"description":{"ar":"","en":""},"ogImageMediaId":null,"noindex":false}}'::jsonb`),
  draftRev: integer().notNull().default(1),
  draftUpdatedAt: ts().notNull().defaultNow(),
  draftUpdatedBy: integer().references(() => adminUser.id, { onDelete: 'set null' }),
  publishedVersionId: integer(),
  publishAt: ts(),
  legalVersion: text(),
  status: text().$type<CmsPageStatus>().notNull().default('draft'),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  check('cms_pages_kind_chk', sql`${t.kind} in ('home','about','contact','landing','standard','course','system_404','system_500')`),
  check('cms_pages_status_chk', sql`${t.status} in ('draft','published','scheduled','archived')`),
  check('cms_pages_draft_size_chk', sql`octet_length(${t.draft}::text) <= 262144`),
]);

/** Immutable published versions (an UPDATE raises: trigger in migration 0003); the last 30 per page are kept. */
export const cmsPageVersions = pgTable('cms_page_versions', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  pageId: integer().notNull().references(() => cmsPages.id, { onDelete: 'cascade' }),
  versionNo: integer().notNull(),
  doc: jsonb().$type<SitePageDoc & { title?: L }>().notNull(),
  publishedAt: ts().notNull().defaultNow(),
  publishedBy: integer().references(() => adminUser.id, { onDelete: 'set null' }),
  note: text(),
}, (t) => [uniqueIndex('cms_page_versions_page_no_uq').on(t.pageId, t.versionNo)]);

export const cmsGlobals = pgTable('cms_globals', {
  key: text().$type<CmsGlobalKey>().primaryKey(),
  draft: jsonb().notNull().default({}),
  draftRev: integer().notNull().default(1),
  draftUpdatedAt: ts().notNull().defaultNow(),
  draftUpdatedBy: integer().references(() => adminUser.id, { onDelete: 'set null' }),
  published: jsonb(),
  publishedAt: ts(),
  publishedBy: integer().references(() => adminUser.id, { onDelete: 'set null' }),
}, (t) => [check('cms_globals_key_chk', sql`${t.key} in ('nav','footer','seo_defaults','announcement','consent_texts','contact','social')`)]);

/** Uploaded images (PNG / JPEG / WebP only), content-addressed under /files/p/…; deleted only when unused. */
export const cmsMedia = pgTable('cms_media', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  sha256: text().notNull().unique(),
  mime: text().$type<CmsMediaMime>().notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  bytes: integer().notNull(),
  variants: jsonb().$type<CmsMediaVariant[]>().notNull().default(sql`'[]'::jsonb`),
  ogVariant: jsonb().$type<CmsMediaVariant>(),
  alt: jsonb().$type<L>().notNull().default(emptyL),
  focal: jsonb().$type<{ x: number; y: number }>(),
  source: text().$type<CmsMediaSource>().notNull().default('upload'),
  createdBy: integer().references(() => adminUser.id, { onDelete: 'set null' }),
  createdAt: ts().notNull().defaultNow(),
  deletedAt: ts(),
}, (t) => [
  check('cms_media_mime_chk', sql`${t.mime} in ('image/png','image/jpeg','image/webp')`),
  check('cms_media_source_chk', sql`${t.source} in ('upload','youtube_poster')`),
]);

/** The site server's cache epoch ('platform' scope only), bumped in the publishing transaction. */
export const siteState = pgTable('site_state', {
  scopeKey: text().primaryKey(),
  epoch: bigint({ mode: 'number' }).notNull().default(0),
  publishedAt: ts(),
});
