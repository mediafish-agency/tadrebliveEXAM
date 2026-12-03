// Copied from ECMS Pro apps/api/test/cms/fixtures.ts and cms-test-env.ts (commit 22554e87), changed: a throw-away copy of
// this BFF's database (created and migrated here), admins are admin_user rows, apiErr shared here.
/**
 * Fixtures of the CMS and media specs. Import FIRST: it sets a temporary FILES_DIR before anything reads env().
 * openCmsDb() creates and migrates a database of its own for the spec file (its pages, the one home page and
 * site_state would collide with other runs and with the dev content of the shared local database) and points
 * DATABASE_URL at it; `up` false = the local database is not running (the file skips itself).
 */
import '../test-env.js';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { siteKeyFrom } from '../../src/cms/site-key.js';
import { setPurgeTargetForTests } from '../../src/cms/site-purge.js';
import { runAsAdmin } from '../../src/core/request-context.js';
import { database, type Db } from '../../src/db/db.js';
import { adminUser } from '../../src/db/schema.js';
import { dbReachable } from '../test-env.js';

export const TEST_SECRET_KEY = process.env.EXAM_SECRET_KEY!;
export const TEST_FILES_DIR = mkdtempSync(join(tmpdir(), 'exam-media-test-'));
process.env.FILES_DIR = TEST_FILES_DIR;

export function removeTestFilesDir(): void {
  rmSync(TEST_FILES_DIR, { recursive: true, force: true });
}

export interface CmsDb {
  up: boolean;
  db: Db;
  /** a second pool: what the site server would see (other sessions) */
  observer: pg.Pool;
  end(): Promise<void>;
}

export async function openCmsDb(): Promise<CmsDb> {
  const observer = new pg.Pool();
  if (!(await dbReachable())) return { up: false, db: null as unknown as Db, observer, end: async () => undefined };
  const base = process.env.DATABASE_URL!;
  const name = `exam_test_cms_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  await migrate(drizzle(pool), { migrationsFolder: new URL('../../drizzle', import.meta.url).pathname });
  await pool.end();
  const obs = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  return {
    up: true,
    db: database().db,
    observer: obs,
    async end() {
      await obs.end().catch(() => undefined);
      await database().pool.end().catch(() => undefined);
      const c = new pg.Client({ connectionString: base });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    },
  };
}

export interface TestAdmin {
  id: number;
  email: string;
}

/** An admin_user row (audit and `published_by` name it). */
export async function mkAdmin(db: Db): Promise<TestAdmin> {
  const email = `cms-${randomBytes(4).toString('hex')}@exam.test`;
  const [row] = await db.insert(adminUser).values({ email, passwordHash: 'x' }).returning({ id: adminUser.id });
  return { id: row!.id, email };
}

/** Run `fn` as `admin` in a request context of its own. */
export const asAdmin = <T>(admin: TestAdmin, fn: () => Promise<T>): Promise<T> => runAsAdmin(admin.id, fn);

/** The status, code and details of the API error `p` rejects with. */
export async function apiErr(p: Promise<unknown>): Promise<{ status: number; code: string; details: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) {
      const b = e.getResponse() as { code: string; details: Record<string, unknown> };
      return { status: e.getStatus(), code: b.code, details: b.details };
    }
    throw e;
  }
  throw new Error('expected an API error');
}

export interface PurgeSeen {
  scope: string;
  epoch: number;
  key: string | undefined;
  /** the committed epoch of the scope when the purge arrived (another session) */
  committedEpoch: number;
}

export interface FakeSite {
  seen: PurgeSeen[];
  /** answer the next purges with this status */
  status: number;
  close(): Promise<void>;
}

/** A loopback server standing in for the site server's POST /__site/purge (purges go there for the rest of the spec). */
export async function fakeSite(observer: pg.Pool): Promise<FakeSite> {
  const site: FakeSite = { seen: [], status: 204, close: async () => undefined };
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      void (async () => {
        const { scope, epoch } = JSON.parse(body) as { scope: string; epoch: number };
        const r = await observer.query('select epoch from site_state where scope_key = $1', [scope]);
        site.seen.push({ scope, epoch, key: req.headers['x-ecms-site-key'] as string | undefined, committedEpoch: Number(r.rows[0]?.epoch ?? 0) });
        res.statusCode = site.status;
        res.end();
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  setPurgeTargetForTests({ url: `http://127.0.0.1:${port}/__site/purge`, key: siteKeyFrom(TEST_SECRET_KEY) });
  site.close = () => new Promise<void>((resolve) => {
    setPurgeTargetForTests(undefined);
    server.close(() => resolve());
  });
  return site;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
