/**
 * BFF tables (03-architecture §5). Only what a shipped route uses: `session`, and the admin site's accounts,
 * sessions and audit (M3, 03 D6); idempotency_key (M4), attribution and tracking_outbox (M6) and audit (M2) are
 * added by the milestone that first writes them.
 */
import { bigint, boolean, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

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
