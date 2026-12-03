/**
 * Login with multi-account (02 I8–I9, 03 §6.2), forgot password (I10), change password (I11), logout (I15), me.
 * Login answers ONE error for an unknown identifier and a wrong password (05 §3 enumeration); a device refusal and
 * a lock are told apart, since neither depends on whether the account exists. Odoo's selection and fp tokens stay
 * in the server session; the Moodle password never leaves IdentityService.finishLogin.
 */
import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { CurrentSession, LoggedInGuard } from '../session/session.guard.js';
import { type ExamSession, SessionService } from '../session/session.service.js';
import { type FlowData, IdentityService, identifierKey, limits, pick, str, TURNSTILE_AFTER_FAILS } from './identity.service.js';
import { langSchema } from './register.controller.js';

const mode = z.enum(['phone', 'account_email']);
const password = z.string().min(1).max(128);
const turnstile = z.string().min(1).max(2048);
const accountId = z.number().int().positive();

const LoginBody = z.strictObject({ identifier: z.string().trim().min(1).max(254), password, mode, lang: langSchema, turnstile: turnstile.optional() });
const SelectBody = z.strictObject({ account_id: accountId });
const PasswordBody = z.strictObject({ current_password: password, new_password: password });
const ForgotStartBody = z.strictObject({ identifier: z.string().trim().min(1).max(254), mode, lang: langSchema });
const ForgotPhonesBody = z.strictObject({ account_id: accountId });
const ForgotSendBody = z.strictObject({ phone_ref: z.string().min(1).max(512), turnstile });
const ForgotVerifyBody = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
const ForgotResetBody = z.strictObject({ new_password: password });

/** APP select-account / forgot-password-accounts cards (Odoo _summarise_account_for_selection) */
const ACCOUNT_KEYS = ['id', 'account_number', 'display_name', 'avatar', 'initial'] as const;
const accounts = (v: unknown) => (Array.isArray(v) ? v.map((a) => pick((a ?? {}) as Record<string, unknown>, ACCOUNT_KEYS)) : []);

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly id: IdentityService,
    private readonly sessions: SessionService,
  ) {}

  @Get('me')
  async me(@Req() req: Request) {
    const s = await this.sessions.load(req);
    if (!s?.moodleUserId) return { logged_in: false };
    return { logged_in: true, user: { id: s.moodleUserId, fullname: (s.data as FlowData).fullname ?? '' } };
  }

  /** The Turnstile site key (public): the login and OTP screens render the widget with it. */
  @Get('turnstile')
  turnstile() {
    return { site_key: env().TURNSTILE_SITE_KEY ?? null };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(LoginBody)) b: z.infer<typeof LoginBody>) {
    const idRules = limits.loginId(identifierKey(b.identifier, b.mode));
    this.id.check(idRules);
    this.id.take(limits.loginIp(req.ip ?? ''));
    if (this.id.limiter.count(idRules[0]!) >= TURNSTILE_AFTER_FAILS && !(await this.id.turnstile(b.turnstile, req))) {
      throw apiError(403, 'turnstile_required');
    }

    const deviceToken = await this.id.deviceToken(req, b.lang);
    // never `supports_device_change_otp`: moving the device binding to a browser would sign the phone out (02 I14)
    const r = await this.id.call('resolve_moodle_credentials', { identifier: b.identifier, password: b.password, mode: b.mode }, { lang: b.lang, deviceToken });
    if (r.ok && r.status === 'multi_account_required') {
      const token = str(r.body['selection_token']);
      const list = accounts(r.body['accounts']);
      if (!token || !list.length) throw apiError(502, 'upstream_error');
      this.id.limiter.clear(idRules);
      await this.id.startFlow(req, res, 'login', b.lang, deviceToken, token);
      return { status: 'select_account', accounts: list };
    }
    if (!r.ok && (r.code === 429 || r.errorKey === 'too_many_attempts' || r.errorKey?.startsWith('device_'))) throw this.id.fail(r);
    const user = r.ok ? await this.id.finishLogin(req, res, r.body, b.lang, deviceToken) : null;
    if (!user) {
      this.id.limiter.hit(idRules);
      const fails = this.id.limiter.count(idRules[0]!);
      throw apiError(401, 'invalid_credentials', fails >= TURNSTILE_AFTER_FAILS ? { turnstile_required: true } : undefined);
    }
    this.id.limiter.clear(idRules);
    return { status: 'ok', user };
  }

  @Post('login/select')
  @HttpCode(200)
  async select(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(SelectBody)) b: z.infer<typeof SelectBody>) {
    const { s, d } = await this.id.flow(req, 'login');
    const r = await this.id.call('finalize_moodle_credentials', { selection_token: d.token, account_selection_id: b.account_id }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    const user = await this.id.finishLogin(req, res, r.body, s.lang, s.deviceToken());
    if (!user) throw apiError(502, 'upstream_error');
    return { status: 'ok', user };
  }

  /** Ends the web session only. The Moodle token is shared with the app and is never revoked here (02 I15). */
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.destroy(req, res);
    return { ok: true };
  }

  /** change_password answers the (possibly rotated) Moodle credentials: the BFF mints the token again (02 I11). */
  @Post('password')
  @HttpCode(200)
  @UseGuards(LoggedInGuard)
  async password(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession, @Body(new ZodPipe(PasswordBody)) b: z.infer<typeof PasswordBody>) {
    this.id.take(limits.password(s.moodleUserId!));
    const r = await this.id.call('change_password', { ...b, moodle_user_id: s.moodleUserId }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    const user = await this.id.finishLogin(req, res, r.body, s.lang, s.deviceToken());
    return { ok: true, user };
  }

  // ---- forgot password (APP forgot-password-* pages): start → phones → send → verify → reset → logged in ----

  @Post('forgot/start')
  @HttpCode(200)
  async forgotStart(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(ForgotStartBody)) b: z.infer<typeof ForgotStartBody>) {
    this.id.take(limits.flowStart('forgot', req.ip ?? ''));
    const deviceToken = await this.id.deviceToken(req, b.lang);
    const r = await this.id.call('forgot_password_start', { identifier: b.identifier, mode: b.mode }, { lang: b.lang, deviceToken });
    if (!r.ok) throw this.id.fail(r);
    const token = str(r.body['fp_token']);
    if (!token) throw apiError(502, 'upstream_error');
    await this.id.startFlow(req, res, 'forgot', b.lang, deviceToken, token);
    return { accounts: accounts(r.body['accounts']), single_account: r.body['single_account'] === true };
  }

  @Post('forgot/phones')
  @HttpCode(200)
  async forgotPhones(@Req() req: Request, @Body(new ZodPipe(ForgotPhonesBody)) b: z.infer<typeof ForgotPhonesBody>) {
    const { s, d } = await this.id.flow(req, 'forgot');
    const r = await this.id.call('forgot_password_phones', { fp_token: d.token, account_id: b.account_id }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    await this.id.followToken(s, r.body, 'fp_token');
    // Odoo's `phone_e164` here is an opaque reference, never the number (REG process_forgot_password_phones)
    const phones = Array.isArray(r.body['phones']) ? r.body['phones'] : [];
    return { phones: phones.map((p: Record<string, unknown>) => ({ ref: p['phone_e164'], masked: p['masked'] })) };
  }

  @Post('forgot/send')
  @HttpCode(200)
  async forgotSend(@Req() req: Request, @Body(new ZodPipe(ForgotSendBody)) b: z.infer<typeof ForgotSendBody>) {
    const { s, d } = await this.id.flow(req, 'forgot');
    const rules = limits.otpSend(`ref:${b.phone_ref}`, req.ip ?? '');
    this.id.check(rules);
    await this.id.requireTurnstile(b.turnstile, req);
    this.id.limiter.hit(rules);
    const r = await this.id.call('forgot_password_send_otp', { fp_token: d.token, phone_e164: b.phone_ref }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    await this.id.followToken(s, r.body, 'fp_token');
    return pick(r.body, ['otp_expires_in', 'channel']);
  }

  @Post('forgot/verify')
  @HttpCode(200)
  async forgotVerify(@Req() req: Request, @Body(new ZodPipe(ForgotVerifyBody)) b: z.infer<typeof ForgotVerifyBody>) {
    this.id.take(limits.otpVerify(req.ip ?? ''));
    const { s, d } = await this.id.flow(req, 'forgot');
    const r = await this.id.call('forgot_password_verify_otp', { fp_token: d.token, otp_code: b.code }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    await this.id.followToken(s, r.body, 'fp_token');
    return { ok: true };
  }

  @Post('forgot/reset')
  @HttpCode(200)
  async forgotReset(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(ForgotResetBody)) b: z.infer<typeof ForgotResetBody>) {
    const { s, d } = await this.id.flow(req, 'forgot');
    const r = await this.id.call('forgot_password_reset', { fp_token: d.token, new_password: b.new_password }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    const user = await this.id.finishLogin(req, res, r.body, s.lang, s.deviceToken());
    if (!user) throw apiError(502, 'upstream_error');
    return { status: 'ok', user };
  }
}

