/**
 * /api/health: the process is up (deploy.sh's check). /api/ready: the database, Odoo and Moodle answer (the uptime
 * monitor, 05 §9). Readiness is cached for 10 s so a flood of probes never becomes a flood of upstream requests.
 */
import { Controller, Get, Module, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { database } from '../db/db.js';

export interface Readiness {
  ok: boolean;
  db: boolean;
  odoo: boolean;
  moodle: boolean;
}

async function answers(url: string, okStatus: (s: number) => boolean): Promise<boolean> {
  try {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    await r.body?.cancel().catch(() => undefined);
    return okStatus(r.status);
  } catch {
    return false;
  }
}

export async function checkReadiness(): Promise<Readiness> {
  const e = env();
  const [db, odoo, moodle] = await Promise.all([
    database().db.execute(sql`select 1`).then(() => true, () => false),
    answers(`${e.ODOO_URL}/web/health`, (s) => s === 200), // Odoo 19 web/controllers/home.py health()
    answers(`${e.MOODLE_URL}/login/token.php`, (s) => s < 500), // no params: Moodle answers a JSON error, no login
  ]);
  return { ok: db && odoo && moodle, db, odoo, moodle };
}

@Controller('api')
export class HealthController {
  private last: { at: number; value: Readiness } | null = null;

  @SkipThrottle()
  @Get('health')
  health(): { ok: true } {
    return { ok: true };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<Readiness> {
    if (!this.last || Date.now() - this.last.at > 10_000) this.last = { at: Date.now(), value: await checkReadiness() };
    if (!this.last.value.ok) res.status(503);
    return this.last.value;
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
