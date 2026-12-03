// Copied from ECMS Pro apps/api/src/site/main.ts (commit 22554e87), changed: exam's own env (site/env.ts), one host, no center payloads or rate limits; the course catalog from the BFF (site/catalog.ts).
/**
 * exam-site — the public-site renderer (03 D10). A second Node process built from apps/api (dist/site/main.js; systemd
 * unit exam-site, SITE_PORT on loopback). It reads only PUBLISHED content with a read-only pool of 2, renders with
 * apps/api/src/site-kit, and never loads Nest, Odoo or Moodle.
 *
 * Boot: hash the web build's site.css / site.js, derive the site key, load the snapshot (retrying until the DB answers),
 * THEN listen — a restart never answers a bare 503: until the port opens Caddy shows its fallback page — and poll
 * `site_state` every 15 s. SIGTERM / SIGINT close the server and the pool.
 */
import { siteKeyFrom } from '../cms/site-key.js';
import { loadWebAssets, resolveWebDist } from './assets.js';
import { HtmlCache } from './cache.js';
import { SiteCatalog } from './catalog.js';
import { createSitePool, PgSiteSource } from './db.js';
import { parseSiteEnv } from './env.js';
import { createSiteServer } from './server.js';
import { SiteStore } from './store.js';

const EPOCH_POLL_MS = 15_000;

const log = (level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}) =>
  console[level === 'info' ? 'log' : level](JSON.stringify({ level, msg, ...extra }));

const e = parseSiteEnv(process.env);
const production = e.NODE_ENV === 'production';
const webDir = resolveWebDist(e.WEB_DIST_DIR);
if (!webDir) log('warn', 'exam-site: no web build found (WEB_DIST_DIR); site.css / site.js are linked unversioned');
const assets = loadWebAssets(webDir);
const siteKey = e.EXAM_SECRET_KEY ? siteKeyFrom(e.EXAM_SECRET_KEY) : null;
if (!siteKey) log('warn', 'exam-site: EXAM_SECRET_KEY is not set; /__site/purge is refused (the 15 s epoch poll still applies)');

const pool = createSitePool(e);
const store = new SiteStore(new PgSiteSource(pool));
const html = new HtmlCache(e.SITE_CACHE_MB * 1024 * 1024);
const catalog = new SiteCatalog(`http://127.0.0.1:${e.PORT}`, fetch, Date.now, (error) => log('warn', 'exam-site catalog unavailable', { error }));

const server = createSiteServer({
  store, html, catalog, assets, siteKey, origin: production ? e.PUBLIC_ORIGIN : null,
  devStatic: production ? null : { filesDir: e.FILES_DIR }, log,
});

/** Load until the DB answers (the port stays closed meanwhile), then keep polling the epoch. */
async function boot(): Promise<void> {
  for (let attempt = 1; !store.snapshot; attempt++) {
    try {
      const s = await store.reload();
      log('info', 'exam-site snapshot loaded', { epoch: s.epoch, pages: s.pages.length, bytes: s.bytes });
    } catch (err) {
      store.lastError = String((err as Error)?.message ?? err);
      log('error', 'exam-site snapshot load failed', { attempt, error: store.lastError });
      await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * attempt)));
    }
  }
}

let polling = false;
const poll = setInterval(() => {
  if (polling || !store.snapshot) return;
  polling = true;
  store.refreshIfChanged()
    .then((changed) => {
      if (!changed) return;
      html.clear();
      log('info', 'exam-site snapshot reloaded (epoch change)', { epoch: store.snapshot?.epoch });
    })
    .catch((err: unknown) => {
      store.lastError = String((err as Error)?.message ?? err);
      log('error', 'exam-site epoch poll failed', { error: store.lastError });
    })
    .finally(() => { polling = false; });
}, EPOCH_POLL_MS);
poll.unref();

void boot().then(() => {
  server.listen(e.SITE_PORT, e.BIND, () => log('info', `exam-site listening on ${e.BIND}:${e.SITE_PORT}`, { web: webDir, css: assets.urls.css }));
});

const stop = () => {
  clearInterval(poll);
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5_000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
