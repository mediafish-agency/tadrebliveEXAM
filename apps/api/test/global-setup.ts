/**
 * Runs once before every test file: applies the migrations to the local test database, so the integration files,
 * which run in parallel, never race to create the same tables. Nothing to do when the database is not running
 * (those files skip themselves).
 */
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

export default async function setup(): Promise<void> {
  const { dbReachable } = await import('./test-env.js');
  if (!(await dbReachable())) return;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await migrate(drizzle(pool), { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
  } finally {
    await pool.end();
  }
}
