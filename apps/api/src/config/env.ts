/**
 * Process environment, validated once (fail fast). Pattern from ECMS Pro `apps/api/src/config/env.ts`.
 * The Odoo and Moodle URLs have NO default on purpose: a dev box must never reach production by accident
 * (hard rule 2). Every key is listed in deploy/api.env.example.
 */
import { z } from 'zod';

/** An empty value in an env file (`KEY=`) counts as not set. */
const optionalText = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());

/** base64 of exactly 32 bytes (`openssl rand -base64 32`). */
export const isSecretKey = (v: string): boolean => /^[A-Za-z0-9+/_-]+={0,2}$/.test(v) && Buffer.from(v, 'base64').length === 32;

const httpUrl = z.string().url().refine((v) => /^https?:\/\//.test(v), 'must be an http(s) URL').transform((v) => v.replace(/\/+$/, ''));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  BIND: z.string().default('127.0.0.1'),
  /** the site's own origin: the CSRF Origin check compares against it */
  PUBLIC_ORIGIN: httpUrl.default('http://localhost:3100'),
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
  /** Moodle base URL (token.php, webservice/rest/server.php, webservice/pluginfile.php) */
  MOODLE_URL: httpUrl,
  MOODLE_SERVICE: z.string().default('moodle_mobile_app'),
  /** Cloudflare Turnstile secret; unset = verification refused (no silent pass) */
  TURNSTILE_SECRET: optionalText,
}).superRefine((e, ctx) => {
  if (e.NODE_ENV !== 'production') return;
  for (const key of ['PUBLIC_ORIGIN', 'ODOO_URL', 'MOODLE_URL'] as const) {
    if (!e[key].startsWith('https://')) ctx.addIssue({ code: 'custom', path: [key], message: `${key} must be https in production` });
  }
});

export type Env = z.infer<typeof EnvSchema>;
export const ENV_KEYS = Object.keys(EnvSchema.shape) as (keyof Env)[];

let cached: Env | null = null;
export function env(): Env {
  if (!cached) cached = EnvSchema.parse(process.env);
  return cached;
}

/** Validate without caching (tests). */
export const parseEnv = (source: Record<string, string | undefined>): Env => EnvSchema.parse(source);
export const isProd = (): boolean => env().NODE_ENV === 'production';
