/**
 * The account's phone numbers (02 I12), with the app's calls (APP user/services/account-phones.ts and
 * components/add-phone-modal): account_phones, then account_add_phone_send_otp → account_add_phone_verify. The Moodle
 * user is the session's, never the browser's; Odoo's add-phone token stays in the session. A resend is another send.
 */
import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { CurrentSession, LoggedInGuard } from '../session/session.guard.js';
import type { ExamSession } from '../session/session.service.js';
import { type FlowData, IdentityService, limits, pick, str } from './identity.service.js';
import { countryCode, otpCode, phoneE164, turnstile } from './register.controller.js';

const SendBody = z.strictObject({ phone_e164: phoneE164, phone_country_code: countryCode, turnstile });
const CodeBody = z.strictObject({ code: otpCode });
const PHONE_KEYS = ['id', 'phone', 'masked', 'is_primary', 'is_verified'] as const;

@Controller('api/account/phones')
@UseGuards(LoggedInGuard)
export class PhonesController {
  constructor(private readonly id: IdentityService) {}

  @Get()
  async list(@CurrentSession() s: ExamSession) {
    const r = await this.id.call('account_phones', { moodle_user_id: s.moodleUserId }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    const phones = Array.isArray(r.body['phones']) ? (r.body['phones'] as Record<string, unknown>[]) : [];
    return { phones: phones.map((p) => pick(p, PHONE_KEYS)) };
  }

  @Post('send')
  @HttpCode(200)
  async send(@Req() req: Request, @CurrentSession() s: ExamSession, @Body(new ZodPipe(SendBody)) b: z.infer<typeof SendBody>) {
    const rules = limits.otpSend(b.phone_e164, req.ip ?? '');
    this.id.check(rules);
    await this.id.requireTurnstile(b.turnstile, req);
    this.id.limiter.hit(rules); // counted before the call: once Odoo is asked, a message may have gone out
    const data = { moodle_user_id: s.moodleUserId, phone_e164: b.phone_e164, phone_country_code: b.phone_country_code };
    const r = await this.id.call('account_add_phone_send_otp', data, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    const token = str(r.body['token']);
    if (!token) throw apiError(502, 'upstream_error');
    await this.id.patchFlow(s, { flow: 'add_phone', token });
    return pick(r.body, ['otp_expires_in']);
  }

  @Post('verify')
  @HttpCode(200)
  async verify(@Req() req: Request, @CurrentSession() s: ExamSession, @Body(new ZodPipe(CodeBody)) b: z.infer<typeof CodeBody>) {
    this.id.take(limits.otpVerify(req.ip ?? ''));
    const d = s.data as FlowData;
    if (d.flow !== 'add_phone' || !d.token) throw apiError(410, 'flow_expired');
    const r = await this.id.call('account_add_phone_verify', { token: d.token, otp_code: b.code }, this.id.ctx(s));
    // a wrong code's answer carries the token for the next try (APP add-phone-modal.ts onVerify)
    await this.id.followToken(s, r.body, 'token');
    if (!r.ok) throw this.id.fail(r);
    await this.id.patchFlow(s, { flow: undefined, token: undefined });
    return { ok: true };
  }
}
