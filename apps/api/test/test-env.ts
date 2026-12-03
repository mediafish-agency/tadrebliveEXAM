/** Env defaults for API tests (import before anything that reads config/env). Never a real host or key. */
import pg from 'pg';

process.env.NODE_ENV ??= 'test';
process.env.DATABASE_URL ??= 'postgres://exam_app:exam_dev_pw@localhost:5434/exam';
process.env.EXAM_SECRET_KEY ??= Buffer.alloc(32, 7).toString('base64');
process.env.PUBLIC_ORIGIN ??= 'https://exam.test';
process.env.ADMIN_ORIGIN ??= 'https://admin.exam.test';
process.env.ODOO_URL ??= 'https://odoo.test';
process.env.ODOO_PUBLIC_KEY ??= 'test-public-key';
process.env.ODOO_SECRET_KEY ??= 'test-secret-key';
process.env.MOODLE_URL ??= 'https://moodle.test';

/** true when the local docker Postgres answers (integration tests skip otherwise). */
export async function dbReachable(): Promise<boolean> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000 });
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}
