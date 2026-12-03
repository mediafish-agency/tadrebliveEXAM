import { readFileSync } from 'node:fs';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;

let shared: { pool: pg.Pool; db: Db } | null = null;

/** The process-wide pool (TLS with the CA verified when DB_SSL_CA is set: the DB VPS). */
export function database(): { pool: pg.Pool; db: Db } {
  if (!shared) {
    const e = env();
    const pool = new pg.Pool({
      connectionString: e.DATABASE_URL,
      max: 10,
      ssl: e.DB_SSL_CA ? { ca: readFileSync(e.DB_SSL_CA, 'utf8') } : undefined,
    });
    pool.on('error', () => undefined); // an idle client's error is reported by the next query
    shared = { pool, db: drizzle(pool, { schema, casing: 'snake_case' }) };
  }
  return shared;
}

export async function closeDatabase(): Promise<void> {
  const s = shared;
  shared = null;
  await s?.pool.end();
}
