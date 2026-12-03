/**
 * BFF tables (03-architecture §5). Only what a shipped route uses: `session` now; idempotency_key (M4),
 * attribution and tracking_outbox (M6) and audit (M2) are added by the milestone that first writes them.
 */
import { index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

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
