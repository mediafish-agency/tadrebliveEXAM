/**
 * What the identity routes share (M2, 02 §1 I1–I16): the Odoo call with transport failures mapped, Odoo errors
 * mapped to codes (no upstream text reaches the browser), the web's device token, the flow state kept in the
 * server-side session, and the end of every login: Moodle token.php → core_webservice_get_site_info → a new session.
 * The Moodle password lives only inside finishLogin.
 */
import { type HttpException, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { apiError } from '../core/http/errors.js';
import { type Rule, RateLimiter } from '../core/rate-limit.js';
import { verifyTurnstile } from '../core/turnstile.js';
import { MoodleClient } from '../moodle/moodle-client.js';
import { OdooClient, OdooTransportError, type OdooCallContext, type OdooCallName, type OdooResult } from '../odoo/odoo-client.js';
import { type ExamSession, SessionService } from '../session/session.service.js';

export type Lang = 'ar' | 'en';
export type Flow = 'register' | 'login' | 'forgot' | 'add_phone';

/** Per-session flow state (session.data): the flow's Odoo token and the phone its OTP limits count on. */
export interface FlowData {
  flow?: Flow;
  token?: string;
  phone?: string;
  extraPhone?: string;
  fullname?: string;
}

export const TURNSTILE = Symbol('TURNSTILE');
export type TurnstileCheck = (token: string, ip: string | undefined) => Promise<boolean>;
export const turnstileFromEnv: TurnstileCheck = (token, ip) => verifyTurnstile(token, ip, { secret: env().TURNSTILE_SECRET });

const MIN = 60_000;
const HOUR = 60 * MIN;
/** 05 §3 */
export const limits = {
  otpSend: (phone: string, ip: string): Rule[] => [
    { key: `otp:${phone}`, limit: 1, windowMs: MIN },
    { key: `otp:${phone}`, limit: 3, windowMs: 15 * MIN },
    { key: `otp:${phone}`, limit: 6, windowMs: 24 * HOUR },
    { key: `otp-ip:${ip}`, limit: 20, windowMs: HOUR },
  ],
  otpVerify: (ip: string): Rule[] => [{ key: `otp-verify-ip:${ip}`, limit: 30, windowMs: HOUR }],
  loginIp: (ip: string): Rule[] => [{ key: `login-ip:${ip}`, limit: 30, windowMs: 15 * MIN }],
  loginId: (id: string): Rule[] => [{ key: `login-id:${id}`, limit: 5, windowMs: 15 * MIN }],
  /** registration start; forgot-password start too (it lists the accounts of a phone) */
  flowStart: (kind: string, ip: string): Rule[] => [{ key: `${kind}-ip:${ip}`, limit: 10, windowMs: HOUR }],
  password: (userId: number): Rule[] => [{ key: `password:${userId}`, limit: 5, windowMs: 15 * MIN }],
  /** profile and picture saves together (each picture is a Moodle upload) */
  profile: (userId: number): Rule[] => [{ key: `profile:${userId}`, limit: 20, windowMs: HOUR }],
};
/** failed logins on one identifier before Turnstile is required (05 §3) */
export const TURNSTILE_AFTER_FAILS = 3;

/** The rate-limit key of a login identifier: a phone by its last 10 digits (as Odoo's S6 throttle), else lower case. */
export function identifierKey(identifier: string, mode: 'phone' | 'account_email'): string {
  const ascii = identifier.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
  return mode === 'phone' ? `p:${ascii.replace(/\D/g, '').slice(-10)}` : `a:${ascii.trim().toLowerCase()}`;
}

/** Only the listed keys of an Odoo body go to the browser (an allowlist: a new Odoo field never leaks by itself). */
export function pick(body: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
}

export const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

@Injectable()
export class IdentityService {
  constructor(
    private readonly odoo: OdooClient,
    private readonly moodle: MoodleClient,
    private readonly sessions: SessionService,
    readonly limiter: RateLimiter,
    @Inject(TURNSTILE) private readonly turnstileCheck: TurnstileCheck,
  ) {}

  /** An Odoo call; a transport failure is 502, or 503 "in doubt" on a write (re-read state before a retry). */
  async call(callname: OdooCallName, data: Record<string, unknown>, ctx: OdooCallContext): Promise<OdooResult<unknown>> {
    try {
      return await this.odoo.call(callname, data, ctx);
    } catch (e) {
      if (e instanceof OdooTransportError) throw apiError(e.inDoubt ? 503 : 502, e.inDoubt ? 'upstream_in_doubt' : 'upstream_unavailable');
      throw e;
    }
  }

  /** The browser-facing error for an Odoo error envelope. */
  fail(r: OdooResult<unknown> & { ok: false }): HttpException {
    const reason = r.errorKey ?? undefined;
    const retry = Number(r.body['retry_after']);
    if (r.code === 429 || reason === 'too_many_attempts') return apiError(429, 'too_many_attempts', Number.isFinite(retry) ? { retry_after: retry } : undefined);
    if (reason?.startsWith('device_')) return apiError(409, 'device_not_allowed', { reason });
    // Odoo's "Session expired" errors carry no key; a keyed 401 is something else (change_password invalid_password)
    if ((r.code === 401 || r.code === 410) && !reason) return apiError(410, 'flow_expired');
    if (r.code === 404) return apiError(404, 'not_found');
    if (r.code === 409) return apiError(409, 'conflict', reason ? { reason } : undefined);
    if (r.code !== null && r.code >= 400 && r.code < 500) return apiError(400, 'rejected', reason ? { reason } : undefined);
    return apiError(502, 'upstream_error', reason ? { reason } : undefined);
  }

  /** Throws 429 when a rule is full. Counts nothing. */
  check(rules: Rule[]): void {
    const wait = this.limiter.retryAfter(rules);
    if (wait) throw apiError(429, 'too_many_attempts', { retry_after: wait });
  }

  /** check(), then count a hit on every rule (limits on attempts, not on outcomes). */
  take(rules: Rule[]): void {
    this.check(rules);
    this.limiter.hit(rules);
  }

  async requireTurnstile(token: string | undefined, req: Request): Promise<void> {
    if (!token || !(await this.turnstileCheck(token, req.ip))) throw apiError(403, 'turnstile_failed');
  }

  turnstile(token: string | undefined, req: Request): Promise<boolean> {
    return token ? this.turnstileCheck(token, req.ip) : Promise.resolve(false);
  }

  /**
   * The browser's Odoo device token: the one the request's session already has, else a new `device_id` with the
   * app's browser payload (no uuid, no isVirtual: Odoo `_payload_is_web`; APP odoo-api.ts sendDeviceId). Binding off
   * → Odoo hands out no token (null). A failure never blocks the flow: Odoo then answers without a device.
   */
  async deviceToken(req: Request, lang: Lang): Promise<string | null> {
    const prev = await this.sessions.load(req);
    const kept = prev?.deviceToken();
    if (kept) return kept;
    try {
      const r = await this.odoo.call<{ deviceToken?: unknown }>('device_id', { deviceManufacturer: 'Web Browser' }, { lang });
      return r.ok ? str(r.data?.deviceToken) : null;
    } catch {
      return null;
    }
  }

  ctx(s: ExamSession): OdooCallContext {
    return { lang: s.lang, deviceToken: s.deviceToken() };
  }

  /** A new anonymous session for a flow (the request's previous session ends: id rotation). */
  startFlow(req: Request, res: Response, flow: Flow, lang: Lang, deviceToken: string | null, token: string): Promise<ExamSession> {
    return this.sessions.create(req, res, { lang, deviceToken, data: { flow, token } satisfies FlowData });
  }

  /** The request's session in that flow, or 410 flow_expired. */
  async flow(req: Request, flow: Flow): Promise<{ s: ExamSession; d: FlowData & { token: string } }> {
    const s = await this.sessions.load(req);
    const d = (s?.data ?? {}) as FlowData;
    if (!s || d.flow !== flow || !d.token) throw apiError(410, 'flow_expired');
    return { s, d: d as FlowData & { token: string } };
  }

  async patchFlow(s: ExamSession, patch: FlowData): Promise<void> {
    await this.sessions.setData(s, { ...s.data, ...patch });
  }

  /** Keep the flow token in step with Odoo's answer (registration answers carry it; forgot-password and add-phone rotate it). */
  async followToken(s: ExamSession, body: Record<string, unknown>, key: 'registration_token' | 'fp_token' | 'token'): Promise<void> {
    const next = str(body[key]);
    if (next && next !== (s.data as FlowData).token) await this.patchFlow(s, { token: next });
  }

  /**
   * Odoo handed out Moodle credentials: mint (or reuse: Moodle keeps one token per user and service) the token,
   * read the user from Moodle itself (never from the browser, 03 D2), and replace the session with a logged-in one.
   * Returns null when the answer has no credentials (a device refusal on registration_complete).
   */
  async finishLogin(req: Request, res: Response, body: Record<string, unknown>, lang: Lang, deviceToken: string | null): Promise<{ id: number; fullname: string } | null> {
    const username = str(body['moodle_username']);
    const password = str(body['moodle_password']);
    if (!username || !password) return null;
    let token: string | null = null;
    let info: { userid?: unknown; fullname?: unknown } = {};
    try {
      const t = await this.moodle.token(username, password);
      if (t.ok) {
        token = t.token;
        info = await this.moodle.call(token, 'core_webservice_get_site_info', {}, lang);
      }
    } catch {
      // a Moodle exception or an outage: Odoo vouched for these credentials, so the fault is server-side
    }
    const id = Number(info.userid);
    if (!token || !Number.isInteger(id) || id <= 0) throw apiError(502, 'moodle_login_failed');
    const fullname = typeof info.fullname === 'string' ? info.fullname : '';
    await this.sessions.create(req, res, { lang, moodleUserId: id, moodleToken: token, deviceToken, data: { fullname } satisfies FlowData });
    return { id, fullname };
  }
}
