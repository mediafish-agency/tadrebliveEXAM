/**
 * Process environment, validated once (fail fast). Pattern from ECMS Pro `apps/api/src/config/env.ts`.
 * The Odoo and Moodle URLs have NO default on purpose: a dev box must never reach production by accident
 * (hard rule 2). Every key is listed in deploy/api.env.example.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** An empty value in an env file (`KEY=`) counts as not set. */
export const optionalText = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());

/** base64 of exactly 32 bytes (`openssl rand -base64 32`). */
export const isSecretKey = (v: string): boolean => /^[A-Za-z0-9+/_-]+={0,2}$/.test(v) && Buffer.from(v, 'base64').length === 32;

export const httpUrl = z.string().url().refine((v) => /^https?:\/\//.test(v), 'must be an http(s) URL').transform((v) => v.replace(/\/+$/, ''));

/** the rails with a web pay page and an INIT entry (F5(ii)); WEB_RAILS picks from these */
export const PAGE_RAILS = ['creditcard', 'refcode', 'fawry_mwallet', 'fawry_myfawry', 'mobilewallet'] as const;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  BIND: z.string().default('127.0.0.1'),
  /** the site's own origin: the CSRF Origin check compares against it */
  PUBLIC_ORIGIN: httpUrl.default('http://localhost:3100'),
  /** admin.exam.tadreb.live's origin: /api/admin/* is CSRF-checked against it instead (03 D6) */
  ADMIN_ORIGIN: httpUrl.default('http://localhost:4320'),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'DATABASE_URL must be a postgres:// URL'),
  /** a CA file = TLS to the database with that CA verified (production: the DB VPS) */
  DB_SSL_CA: optionalText,
  /** seals Moodle and device tokens at rest (core/crypto/secret-box.ts) */
  EXAM_SECRET_KEY: z.string().refine(isSecretKey, 'EXAM_SECRET_KEY must be base64 of 32 bytes'),
  /** comma-separated previous keys, open-only, during a rotation */
  EXAM_SECRET_KEYS_OLD: optionalText.refine(
    (v) => v === undefined || v.split(',').map((k) => k.trim()).filter(Boolean).every(isSecretKey),
    'EXAM_SECRET_KEYS_OLD must be comma-separated base64 keys of 32 bytes',
  ),
  /** Odoo base URL; the gateway is {ODOO_URL}/api/call (APP odoo-api.ts performCall) */
  ODOO_URL: httpUrl,
  /** the app's mf.mobile_app keypair (07 Q-P0-1: the same record as the app) */
  ODOO_PUBLIC_KEY: z.string().min(1),
  ODOO_SECRET_KEY: z.string().min(1),
  /** instead of the three above: the mobile app's moodle.config.json, read as the app reads it (withAppOdooConfig) */
  ODOO_APP_CONFIG: optionalText,
  /** which of its environments; no default: the app's own file says live */
  ODOO_ENV: z.enum(['test', 'live']).optional(),
  /** Moodle base URL (token.php, webservice/rest/server.php, webservice/pluginfile.php) */
  MOODLE_URL: httpUrl,
  MOODLE_SERVICE: z.string().default('moodle_mobile_app'),
  /** Cloudflare Turnstile secret; unset = verification refused (no silent pass) */
  TURNSTILE_SECRET: optionalText,
  /** its public site key: the browser renders the widget with it (GET /api/auth/turnstile) */
  TURNSTILE_SITE_KEY: optionalText,
  /** the site server's loopback port (03 D10): publishing purges its cache there; unset = nothing is sent (dev, tests) */
  SITE_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  /** where uploaded images are stored (served by Caddy at /files/*); production: outside the release directory */
  FILES_DIR: z.string().default('./.data/files'),
  /** comma-separated exact hosts (URL.host, port included) a hosted payment page may be on; unset = any, and the cart
   *  route logs each host so it can be pinned. Optional in production: the live host is seen only at the first payment */
  PAY_HOSTS: optionalText,
  /** the rails this deployment offers, comma-separated PAGE_RAILS names; each P4 rail is added only after its P7 run (R5).
   *  Unset: the card only. Any other name fails here, at boot */
  WEB_RAILS: z.preprocess((v) => (typeof v === 'string' && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined),
    z.array(z.enum(PAGE_RAILS)).default(['creditcard'])),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV !== 'production') return;
  for (const key of ['PUBLIC_ORIGIN', 'ADMIN_ORIGIN', 'ODOO_URL', 'MOODLE_URL'] as const) {
    if (!e[key].startsWith('https://')) ctx.addIssue({ code: 'custom', path: [key], message: `${key} must be https in production` });
  }
});

export type Env = z.infer<typeof EnvSchema>;
export const ENV_KEYS = Object.keys(EnvSchema.shape) as (keyof Env)[];

type Source = Record<string, string | undefined>;

/**
 * Odoo's URL and keys from the mobile app's own moodle.config.json, chosen the way the app chooses them (APP
 * src/core/services/odoo-api.ts: `odooenv` picks `<env>odooserverurl`, `<env>odooapppublickey`,
 * `<env>odooappsecretkey`), so the keys are never copied into another file. A value set in the environment wins.
 * `live` is production-only: a dev box never reaches the production Odoo (hard rule 2).
 */
export function withAppOdooConfig(source: Source): Source {
  const path = source['ODOO_APP_CONFIG']?.trim();
  if (!path) return source;
  const which = source['ODOO_ENV'];
  if (which !== 'test' && which !== 'live') throw new Error('ODOO_APP_CONFIG needs ODOO_ENV=test or ODOO_ENV=live');
  if (which === 'live' && source['NODE_ENV'] !== 'production') throw new Error('ODOO_ENV=live is for production only');
  let cfg: Record<string, unknown>;
  try {
    cfg = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    // no parser message: it may quote part of the file, keys included
    throw new Error(`ODOO_APP_CONFIG: cannot read ${path} as JSON`);
  }
  const from = (key: string) => (typeof cfg[key] === 'string' && cfg[key] !== '' ? (cfg[key] as string) : undefined);
  return {
    ...source,
    ODOO_URL: source['ODOO_URL'] || from(`${which}odooserverurl`),
    ODOO_PUBLIC_KEY: source['ODOO_PUBLIC_KEY'] || from(`${which}odooapppublickey`),
    ODOO_SECRET_KEY: source['ODOO_SECRET_KEY'] || from(`${which}odooappsecretkey`),
  };
}

let cached: Env | null = null;
export function env(): Env {
  if (!cached) cached = parseEnv(process.env);
  return cached;
}

/** Validate without caching (tests). */
export const parseEnv = (source: Source): Env => EnvSchema.parse(withAppOdooConfig(source));
export const isProd = (): boolean => env().NODE_ENV === 'production';
