// Copied from ECMS Pro apps/api/src/site/db.ts (commit 22554e87), changed: exam's tables only (pages, globals, media, epoch); SITE_DATABASE_URL or DATABASE_URL, both read-only sessions.
/**
 * The site server's database access (03 D10): a pool of 2, SELECT-only. With SITE_DATABASE_URL the role can be a
 * SELECT-only one; without it the BFF's URL is used with `default_transaction_read_only=on`, which guards against bugs,
 * not a compromise. Every query is parameterized.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { SiteEnv } from './env.js';
import type { RawMedia, RawPage, SiteData, SiteSource } from './store.js';

export const SITE_POOL_MAX = 2;

/**
 * Session settings of every connection: read-only, and no statement may wait long — a lock held by a migration or a
 * stalled server must never pin one of the two connections (the epoch poll would stop).
 */
export const SITE_SESSION_OPTIONS = '-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=2000 -c idle_in_transaction_session_timeout=30000';

/**
 * Client-side bound of a query: a network that drops packets (no RST) leaves the server's statement_timeout unheard,
 * so the client gives up too; the pool then discards that connection (released with the error).
 */
export const SITE_QUERY_TIMEOUT_MS = 8_000;

/**
 * The URL as the pool takes it: an `options` in the URL is MERGED with SITE_SESSION_OPTIONS — node-postgres would
 * otherwise let the URL's `options` replace them and lose the timeouts. SITE_SESSION_OPTIONS come last, so they win.
 */
export function siteUrlConfig(raw: string): { connectionString: string; options: string } {
  const url = new URL(raw);
  const urlOptions = url.searchParams.get('options') ?? '';
  url.searchParams.delete('options');
  return { connectionString: url.toString(), options: `${urlOptions} ${SITE_SESSION_OPTIONS}`.trim() };
}

export function createSitePool(e: Pick<SiteEnv, 'DATABASE_URL' | 'SITE_DATABASE_URL' | 'DB_SSL_CA'>): pg.Pool {
  const pool = new pg.Pool({
    ...siteUrlConfig(e.SITE_DATABASE_URL ?? e.DATABASE_URL),
    ssl: e.DB_SSL_CA ? { ca: readFileSync(e.DB_SSL_CA, 'utf8') } : undefined,
    max: SITE_POOL_MAX, idleTimeoutMillis: 60_000, connectionTimeoutMillis: 8_000, query_timeout: SITE_QUERY_TIMEOUT_MS, keepAlive: true, application_name: 'exam-site',
  });
  // a dropped connection must reject its query, never crash the process
  pool.on('error', () => undefined);
  pool.on('connect', (client) => client.on('error', () => undefined));
  return pool;
}

const PAGES_SQL = `
  SELECT p.id, p.slug, p.kind, p.title, p.langs, p.legal_version AS "legalVersion", v.doc, v.published_at AS "publishedAt"
    FROM cms_pages p JOIN cms_page_versions v ON v.id = p.published_version_id
   WHERE p.status <> 'archived'
   ORDER BY p.id`;
const GLOBALS_SQL = `SELECT key, published FROM cms_globals WHERE published IS NOT NULL`;
const MEDIA_SQL = `SELECT id, mime, width, height, variants, og_variant AS "ogVariant", alt, focal FROM cms_media WHERE deleted_at IS NULL`;
const EPOCH_SQL = `SELECT epoch FROM site_state WHERE scope_key = 'platform'`;

/** The SQL source of the snapshot. */
export class PgSiteSource implements SiteSource {
  constructor(private readonly pool: pg.Pool) {}

  async epoch(): Promise<number> {
    const r = await this.pool.query<{ epoch: string | number }>(EPOCH_SQL);
    return Number(r.rows[0]?.epoch ?? 0);
  }

  async load(): Promise<SiteData> {
    const c = await this.pool.connect();
    let failed: Error | undefined;
    try {
      // one consistent view of everything a publish changes together
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const q = async <T extends pg.QueryResultRow>(sql: string) => (await c.query<T>(sql)).rows;
      const epochRows = await q<{ epoch: string | number }>(EPOCH_SQL);
      const pages = await q<RawPage>(PAGES_SQL);
      const globals = await q<{ key: string; published: unknown }>(GLOBALS_SQL);
      const media = await q<RawMedia>(MEDIA_SQL);
      await c.query('COMMIT');
      return { epoch: Number(epochRows[0]?.epoch ?? 0), pages, globals, media };
    } catch (e) {
      failed = e instanceof Error ? e : new Error(String(e));
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      // a failed load (a timeout above all) may leave the connection mid-query: the pool discards it
      c.release(failed);
    }
  }
}
