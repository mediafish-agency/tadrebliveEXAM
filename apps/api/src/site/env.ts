/**
 * The site server's environment (03 D10): its own schema, so exam-site needs neither the Odoo nor the Moodle keys. It
 * reads the BFF's env file (deploy/api.env.example lists every key); unknown keys are ignored.
 */
import { z } from 'zod';
import { httpUrl, isSecretKey, optionalText } from '../config/env.js';

const pgUrl = z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL');

const SiteEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  BIND: z.string().default('127.0.0.1'),
  SITE_PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  /**
   * the BFF's port (the same env file): the course pages read its catalog at http://127.0.0.1:PORT.
   * shortcut: assumes the BFF listens on loopback (deploy: BIND=127.0.0.1); add a SITE_API_URL key if it ever moves
   */
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  /** the public site's origin: canonical, OG and sitemap URLs in production */
  PUBLIC_ORIGIN: httpUrl.default('http://localhost:3100'),
  DATABASE_URL: pgUrl,
  /** a SELECT-only role for the site server; unset = DATABASE_URL in read-only sessions */
  SITE_DATABASE_URL: optionalText.pipe(pgUrl.optional()),
  DB_SSL_CA: optionalText,
  /** unset = /__site/purge refused (the 15 s epoch poll still applies) */
  EXAM_SECRET_KEY: optionalText.refine((v) => v === undefined || isSecretKey(v), 'EXAM_SECRET_KEY must be base64 of 32 bytes'),
  /** the HTML cache's size */
  SITE_CACHE_MB: z.coerce.number().int().min(1).max(512).default(64),
  /** the student web build (site.css, site.js, fonts); unset = found next to the release */
  WEB_DIST_DIR: optionalText,
  FILES_DIR: z.string().default('./.data/files'),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV === 'production' && !e.PUBLIC_ORIGIN.startsWith('https://')) ctx.addIssue({ code: 'custom', path: ['PUBLIC_ORIGIN'], message: 'PUBLIC_ORIGIN must be https in production' });
});

export type SiteEnv = z.infer<typeof SiteEnvSchema>;
export const SITE_ENV_KEYS = Object.keys(SiteEnvSchema.shape) as (keyof SiteEnv)[];
export const parseSiteEnv = (source: Record<string, string | undefined>): SiteEnv => SiteEnvSchema.parse(source);
