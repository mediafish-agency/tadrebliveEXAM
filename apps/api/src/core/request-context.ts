/**
 * The per-request context the copied ECMS CMS code expects (ECMS core/tenancy/tenant-context.ts), for this BFF's single
 * database: the open transaction (pconn / runInPlatformTx, nested calls reuse it), callbacks that run only after its
 * commit (queueAfterCommit: the site purge), the logged-in admin (maybeUser, set by AdminGuard) and the audit trail
 * (platformAuditLog → admin_audit). Same names as ECMS, so the copied files change only their imports.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { audit } from '../admin/accounts.js';
import { database, type Db } from '../db/db.js';

/** The database or the open transaction (ECMS PlatformConn). */
export type PlatformConn = Db;

interface Ctx {
  req?: Request;
  adminId?: number;
  tx?: PlatformConn;
  /** after-commit callbacks of the open transaction */
  after?: (() => void)[];
}

const als = new AsyncLocalStorage<Ctx>();

/** Express middleware (app-setup.ts): every request runs in a context of its own. */
export function requestContext(req: Request, _res: Response, next: NextFunction): void {
  als.run({ req }, next);
}

/** Tests and the server command: run `fn` in a context of its own, as admin `adminId`. */
export const runAsAdmin = <T>(adminId: number | undefined, fn: () => T): T => als.run({ adminId }, fn);

/** AdminGuard: the admin of this request. */
export function setContextAdmin(id: number): void {
  const c = als.getStore();
  if (c) c.adminId = id;
}

export const maybeUser = (): { id: number } | undefined => {
  const id = als.getStore()?.adminId;
  return id === undefined ? undefined : { id };
};

export const pconn = (): PlatformConn => als.getStore()?.tx ?? database().db;

/** `ptx`: the open transaction (site-purge.ts keys its queue by it). */
export const maybeCtx = (): { ptx?: PlatformConn } | undefined => {
  const c = als.getStore();
  return c && { ptx: c.tx };
};

/** Queue `fn` for after the open transaction's commit (never after a rollback); false when none is open. */
export function queueAfterCommit(fn: () => void): boolean {
  const after = als.getStore()?.after;
  if (!after) return false;
  after.push(fn);
  return true;
}

/** Run `fn` in a transaction; inside one already, it joins it. Outside a request it opens a context of its own. */
export async function runInPlatformTx<T>(fn: (tx: PlatformConn) => Promise<T>): Promise<T> {
  const c = als.getStore();
  if (!c) return als.run({}, () => runInPlatformTx(fn));
  if (c.tx) return fn(c.tx);
  const after: (() => void)[] = [];
  c.after = after;
  let out: T;
  try {
    out = await database().db.transaction(async (tx) => {
      c.tx = tx as unknown as PlatformConn;
      try {
        return await fn(c.tx);
      } finally {
        c.tx = undefined;
      }
    });
  } finally {
    c.after = undefined;
  }
  for (const done of after) {
    try {
      done();
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'after-commit callback failed', err: e instanceof Error ? e.message : String(e) }));
    }
  }
  return out;
}

/** An admin_audit row for the request's admin (ECMS platformAuditLog; the tenant argument is always null here). Never throws. */
export async function platformAuditLog(action: string, _tenantId: null, details: Record<string, unknown> = {}): Promise<void> {
  const c = als.getStore();
  await audit(action, c?.adminId ?? null, details, c?.req).catch((e: unknown) =>
    console.error(JSON.stringify({ level: 'error', msg: 'audit failed', action, err: e instanceof Error ? e.message : String(e) })));
}

/** The PostgreSQL error of a failed query (Drizzle wraps it in `cause`), or undefined. */
export function pgError(e: unknown): { code?: string; constraint?: string } | undefined {
  const pg = (e as { cause?: unknown })?.cause ?? e;
  return pg && typeof pg === 'object' && typeof (pg as { code?: unknown }).code === 'string' ? (pg as { code?: string; constraint?: string }) : undefined;
}
