/**
 * Registration (02 I2–I7, 03 §6.1): the app's 9-step Odoo session, with the registration token kept in the server
 * session. Field names are the app's (APP login/pages/<step>/*.ts saveStep calls; Odoo mf_registration_session.py
 * _save_<step>_step); Odoo stays the validator. Every body is a strict schema, so a browser cannot add keys such
 * as device_token or moodle_user_id to what Odoo receives.
 */
import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import type { ExamSession } from '../session/session.service.js';
import type { Rule } from '../core/rate-limit.js';
import { type FlowData, IdentityService, limits, pick, str, type Lang } from './identity.service.js';

export const phoneE164 = z.string().regex(/^\+[1-9]\d{6,14}$/);
const phoneLocal = z.string().max(20);
export const countryCode = z.string().max(3);
const name = z.string().trim().min(1).max(100);
const gender = z.enum(['male', 'female']);
export const turnstile = z.string().min(1).max(2048);
export const otpCode = z.string().regex(/^\d{6}$/);
export const langSchema = z.enum(['ar', 'en']).default('ar');
const opt = (max: number) => z.string().max(max).optional();

/** registration_save_step payloads after the OTP (account_signup goes through POST signup) */
export const STEP_SCHEMAS = {
  password_setup: z.strictObject({ password: z.string().min(1).max(128) }),
  account_information: z.strictObject({ first_name: name, last_name: name, gender, date_of_birth: z.string().max(32) }),
  account_address: z.strictObject({
    country_id: z.number().int().positive(), state_id: z.number().int().positive().nullable().optional(),
    street: opt(200), city: opt(100), zip: opt(20),
  }),
  education_information: z.strictObject({
    education_system_code: z.string().max(64), education_language_code: opt(64), education_stage_code: opt(64),
    education_grade_code: opt(64), education_branch_code: opt(64),
  }),
  parent_information: z.strictObject({
    first_name: name, last_name: name, gender, relation: z.string().min(1).max(32),
    phone_e164: phoneE164, phone_local: phoneLocal, phone_country_code: countryCode,
  }),
  // ~670 KB of image; the JSON body limit is 1 MB (app-setup.ts)
  user_image: z.strictObject({ user_image_base64: z.string().max(900_000) }),
  more_contact: z.strictObject({
    extra_mobile_e164: z.union([phoneE164, z.literal('')]).optional(), extra_mobile_local: opt(20),
    extra_mobile_country_code: opt(3), extra_email: z.union([z.email().max(254), z.literal('')]).optional(),
  }),
} as const;
type Step = keyof typeof STEP_SCHEMAS;

const StartBody = z.strictObject({ lang: langSchema });
const SignupBody = z.strictObject({ phone_e164: phoneE164, phone_local: phoneLocal, phone_country_code: countryCode, turnstile });
const TurnstileBody = z.strictObject({ turnstile });
const CodeBody = z.strictObject({ code: otpCode });
const CompleteBody = z.strictObject({ password: z.string().min(1).max(128) });
const LangQuery = z.object({ lang: langSchema });
const code = z.string().regex(/^\d{1,12}$/);
/** The education cascade, one level at a time (APP account-education-information.ts): each level names its parent. */
const ChildrenQuery = z.discriminatedUnion('type', [
  z.strictObject({ lang: langSchema, type: z.literal('stages'), system_code: code, language_code: z.string().max(64).optional() }),
  z.strictObject({ lang: langSchema, type: z.literal('grades'), stage_code: code }),
  z.strictObject({ lang: langSchema, type: z.literal('branches'), grade_code: code }),
]);

const STEP_KEYS = ['current_step', 'state', 'require_parent_step'] as const;
const OTP_KEYS = ['otp_expires_in', 'channel', 'current_step', 'state'] as const;
const RESUME_KEYS = [
  'current_step', 'state', 'step_status', 'phone_e164', 'otp_verified', 'saved_account_info', 'saved_education_info',
  'saved_parent_info', 'saved_user_image', 'saved_more_contact',
] as const;

@Controller('api/register')
export class RegisterController {
  constructor(private readonly id: IdentityService) {}

  @Post('start')
  async start(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(StartBody)) b: z.infer<typeof StartBody>) {
    this.id.take(limits.flowStart('register', req.ip ?? ''));
    const deviceToken = await this.id.deviceToken(req, b.lang);
    const r = await this.id.call('registration_start', {}, { lang: b.lang, deviceToken });
    if (!r.ok) throw this.id.fail(r);
    const token = str(r.body['registration_token']);
    if (!token) throw apiError(502, 'upstream_error');
    await this.id.startFlow(req, res, 'register', b.lang, deviceToken, token);
    return pick(r.body, STEP_KEYS);
  }

  /** The session's state and saved answers, to prefill the forms (registration_resume). */
  @Get()
  async resume(@Req() req: Request) {
    const { s, d } = await this.id.flow(req, 'register');
    const r = await this.id.call('registration_resume', { registration_token: d.token }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    return pick(r.body, RESUME_KEYS);
  }

  /** Step 1: the phone, then the first OTP (03 §6.1). Turnstile and the OTP limits come before Odoo is called. */
  @Post('signup')
  async signup(@Req() req: Request, @Body(new ZodPipe(SignupBody)) b: z.infer<typeof SignupBody>) {
    const { s, d } = await this.id.flow(req, 'register');
    const rules = limits.otpSend(b.phone_e164, req.ip ?? '');
    this.id.check(rules);
    await this.id.requireTurnstile(b.turnstile, req);
    const { turnstile: _, ...fields } = b;
    // otp_channel as the app sends it (APP account-signup.ts); Odoo moves +20 numbers from SMS to WhatsApp itself
    const saved = await this.id.call('registration_save_step', { ...fields, otp_channel: 'sms', registration_token: d.token, step: 'account_signup' }, this.id.ctx(s));
    if (!saved.ok) throw this.id.fail(saved);
    await this.id.followToken(s, saved.body, 'registration_token');
    await this.id.patchFlow(s, { phone: b.phone_e164 });
    return this.sendOtp(s, 'registration_send_otp', rules);
  }

  @Post('otp/resend')
  async resend(@Req() req: Request, @Body(new ZodPipe(TurnstileBody)) b: z.infer<typeof TurnstileBody>) {
    const { s, d } = await this.id.flow(req, 'register');
    if (!d.phone) throw apiError(400, 'rejected', { reason: 'no_phone' });
    const rules = limits.otpSend(d.phone, req.ip ?? '');
    this.id.check(rules);
    await this.id.requireTurnstile(b.turnstile, req);
    return this.sendOtp(s, 'registration_send_otp', rules);
  }

  @Post('otp/verify')
  async verify(@Req() req: Request, @Body(new ZodPipe(CodeBody)) b: z.infer<typeof CodeBody>) {
    return this.verifyOtp(req, 'registration_verify_otp', b.code);
  }

  /** The secondary mobile of more_contact (optional): saved by that step first, as the app does. */
  @Post('extra-mobile/otp/send')
  async extraSend(@Req() req: Request, @Body(new ZodPipe(TurnstileBody)) b: z.infer<typeof TurnstileBody>) {
    const { s, d } = await this.id.flow(req, 'register');
    if (!d.extraPhone) throw apiError(400, 'rejected', { reason: 'no_extra_mobile' });
    const rules = limits.otpSend(d.extraPhone, req.ip ?? '');
    this.id.check(rules);
    await this.id.requireTurnstile(b.turnstile, req);
    return this.sendOtp(s, 'registration_send_extra_mobile_otp', rules);
  }

  @Post('extra-mobile/otp/verify')
  async extraVerify(@Req() req: Request, @Body(new ZodPipe(CodeBody)) b: z.infer<typeof CodeBody>) {
    return this.verifyOtp(req, 'registration_verify_extra_mobile_otp', b.code);
  }

  @Post('step/:step')
  async step(@Req() req: Request, @Param('step') step: string, @Body() raw: unknown) {
    if (!Object.hasOwn(STEP_SCHEMAS, step)) throw new NotFoundException();
    const fields = new ZodPipe(STEP_SCHEMAS[step as Step]).transform(raw) as Record<string, unknown>;
    const { s, d } = await this.id.flow(req, 'register');
    // the BFF's keys last: the browser cannot set the token or the step
    const r = await this.id.call('registration_save_step', { ...fields, registration_token: d.token, step }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    await this.id.followToken(s, r.body, 'registration_token');
    if (step === 'more_contact') await this.id.patchFlow(s, { extraPhone: str(fields['extra_mobile_e164']) ?? undefined });
    return pick(r.body, STEP_KEYS);
  }

  /**
   * registration_complete creates the account, the app login and the Moodle user, and answers the Moodle
   * credentials; the BFF logs the student in with them (03 §6.1). The app sends the password again here too
   * (APP registration.ts complete), because the session never stores it.
   */
  @Post('complete')
  async complete(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(CompleteBody)) b: z.infer<typeof CompleteBody>) {
    const { s, d } = await this.id.flow(req, 'register');
    const r = await this.id.call('registration_complete', { registration_token: d.token, password: b.password }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    const user = await this.id.finishLogin(req, res, r.body, s.lang, s.deviceToken());
    if (!user) {
      await this.id.patchFlow(s, { flow: undefined, token: undefined });
      return { registered: true, logged_in: false, reason: str(r.body['device_error_key']) };
    }
    return { registered: true, logged_in: true, user };
  }

  /** Counted before the call: once Odoo is asked, a message may have gone out whatever the answer. */
  private async sendOtp(s: ExamSession, callname: 'registration_send_otp' | 'registration_send_extra_mobile_otp', rules: Rule[]) {
    this.id.limiter.hit(rules);
    const r = await this.id.call(callname, { registration_token: (s.data as FlowData).token }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    return pick(r.body, OTP_KEYS);
  }

  private async verifyOtp(req: Request, callname: 'registration_verify_otp' | 'registration_verify_extra_mobile_otp', code: string) {
    this.id.take(limits.otpVerify(req.ip ?? ''));
    const { s, d } = await this.id.flow(req, 'register');
    const r = await this.id.call(callname, { registration_token: d.token, otp_code: code }, this.id.ctx(s));
    if (!r.ok) throw this.id.fail(r);
    await this.id.followToken(s, r.body, 'registration_token');
    return pick(r.body, STEP_KEYS);
  }
}

/** Lists the registration forms need (public, read-only). */
@Controller('api/lookups')
export class LookupsController {
  constructor(private readonly id: IdentityService) {}

  @Get('countries')
  async countries(@Query(new ZodPipe(LangQuery)) q: z.infer<typeof LangQuery>) {
    return this.lookup('get_countries', {}, q.lang, ['countries']);
  }

  @Get('countries/:id/states')
  async states(@Param('id') id: string, @Query(new ZodPipe(LangQuery)) q: z.infer<typeof LangQuery>) {
    const countryId = Number(id);
    if (!Number.isInteger(countryId) || countryId <= 0) throw new NotFoundException();
    return this.lookup('get_country_states', { country_id: countryId }, q.lang, ['states']);
  }

  @Get('education')
  async education(@Query(new ZodPipe(LangQuery)) q: z.infer<typeof LangQuery>) {
    return this.lookup('get_education_options', {}, q.lang, ['systems', 'languages']);
  }

  /** Stages of a system (and language), grades of a stage, branches of a grade: `{type, items: [{code, name}]}`. */
  @Get('education/children')
  async educationChildren(@Query(new ZodPipe(ChildrenQuery)) q: z.infer<typeof ChildrenQuery>) {
    const { lang, ...data } = q;
    return this.lookup('get_education_children', data, lang, ['type', 'items']);
  }

  /** The parent's relation to the student (father, mother…): Odoo's `code` is what parent_information sends. */
  @Get('relations')
  async relations(@Query(new ZodPipe(LangQuery)) q: z.infer<typeof LangQuery>) {
    return this.lookup('get_relation_options', {}, q.lang, ['options']);
  }

  private async lookup(callname: 'get_countries' | 'get_country_states' | 'get_education_options' | 'get_education_children' | 'get_relation_options', data: Record<string, unknown>, lang: Lang, keys: string[]) {
    // the app passes the UI language in the payload too (APP account-address.ts); Odoo reads payload.lang
    const r = await this.id.call(callname, data, { lang });
    if (!r.ok) throw this.id.fail(r);
    return pick(r.body, keys);
  }
}

