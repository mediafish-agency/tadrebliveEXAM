// Copied from ECMS Pro apps/api/src/cms/site-purge.ts (commit 22554e87), changed: sent when SITE_PORT is set; a failure is logged (no ops alerts, no purge stats or health probe here).
/**
 * The site server's cache epoch and purge (03 D10). A write that changes what the public site shows bumps
 * `site_state.epoch` INSIDE its runInPlatformTx(); once that transaction committed, the BFF sends
 * `POST http://127.0.0.1:SITE_PORT/__site/purge {scope, epoch}` with `X-ECMS-Site-Key`. The site server re-reads
 * site_state until `epoch >= sent`, then evicts. Several bumps of one transaction send one purge per scope (the highest
 * epoch). A rollback sends nothing.
 *
 * A purge never blocks or fails the write: it runs after the commit, without being awaited, and a failure (site server
 * down, a wrong key) is logged; the site server notices the new epoch on its own within 15 s anyway. Nothing is sent
 * while SITE_PORT is unset.
 */
import { sql } from 'drizzle-orm';
import { SITE_INTERNAL_PATHS, SITE_KEY_HEADER, SITE_SCOPE_PLATFORM, type SitePurgeRequest } from '@exam/shared';
import { env } from '../config/env.js';
import { maybeCtx, queueAfterCommit, type PlatformConn } from '../core/request-context.js';
import { siteKey } from './site-key.js';

export interface PurgeTarget {
  url: string;
  key: string;
}

export type PurgeOutcome = 'sent' | 'skipped' | 'failed';

const PURGE_TIMEOUT_MS = 2_000;

let targetOverride: PurgeTarget | null | undefined;

/** Where purges go: the site server on loopback when SITE_PORT is set; else null (nothing sent). */
export function purgeTarget(): PurgeTarget | null {
  if (targetOverride !== undefined) return targetOverride;
  const port = env().SITE_PORT;
  return port ? { url: `http://127.0.0.1:${port}${SITE_INTERNAL_PATHS.purge}`, key: siteKey() } : null;
}

/** Tests only: send purges to `target` (null = never send; undefined = from env again). */
export function setPurgeTargetForTests(target: PurgeTarget | null | undefined): void {
  targetOverride = target;
}

/** One purge call. Never throws: a failure is logged. */
export async function sendSitePurge(scope: string, epoch: number): Promise<PurgeOutcome> {
  const target = purgeTarget();
  if (!target) return 'skipped';
  const body: SitePurgeRequest = { scope, epoch };
  try {
    const res = await fetch(target.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SITE_KEY_HEADER]: target.key },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
    });
    await res.arrayBuffer().catch(() => undefined);
    if (!res.ok) throw new Error(`status ${res.status}`);
    return 'sent';
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn(JSON.stringify({ level: 'warn', msg: 'site purge failed', scope, epoch, err: error }));
    return 'failed';
  }
}

/** Run `fn` after the open transaction's commit (dropped on rollback), or now outside one (bus.ts afterCommit). */
function afterCommit(fn: () => void): void {
  if (!queueAfterCommit(fn)) fn();
}

/** Purges queued by the open platform transaction: scope → highest epoch (one after-commit callback per transaction). */
const queued = new WeakMap<object, Map<string, number>>();

function queuePurge(scope: string, epoch: number): void {
  const tx = maybeCtx()?.ptx;
  if (!tx) {
    afterCommit(() => void sendSitePurge(scope, epoch));
    return;
  }
  let scopes = queued.get(tx);
  if (!scopes) {
    const fresh = new Map<string, number>();
    queued.set(tx, fresh);
    scopes = fresh;
    afterCommit(() => {
      queued.delete(tx);
      for (const [s, e] of fresh) void sendSitePurge(s, e);
    });
  }
  scopes.set(scope, Math.max(scopes.get(scope) ?? 0, epoch));
}

/**
 * Bump the epoch of `scope` in `conn` (the caller's runInPlatformTx transaction) and queue the purge for after its
 * commit. Returns the new epoch.
 */
export async function bumpSiteEpoch(conn: PlatformConn, scope: string = SITE_SCOPE_PLATFORM): Promise<number> {
  const r = await conn.execute(sql`
    insert into site_state (scope_key, epoch, published_at) values (${scope}, 1, now())
    on conflict (scope_key) do update set epoch = site_state.epoch + 1, published_at = now()
    returning epoch`);
  const epoch = Number((r.rows[0] as { epoch: number | string }).epoch);
  queuePurge(scope, epoch);
  return epoch;
}
