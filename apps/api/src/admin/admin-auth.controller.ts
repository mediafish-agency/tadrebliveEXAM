/**
 * Admin login (03 D6, 05 §3): email + password + authenticator code in one request, one answer for every failure.
 * Limits: 5 attempts per email and 20 per IP in 15 min, counted on failures only (a success clears the email's).
 */
import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { RateLimiter, type Rule } from '../core/rate-limit.js';
import { audit, checkLogin, normalizeEmail } from './accounts.js';
import { AdminGuard, CurrentAdmin } from './admin.guard.js';
import { AdminSessionService, type CurrentAdminInfo } from './admin-session.service.js';

const WINDOW = 15 * 60_000;
export const adminLoginRules = (email: string, ip: string): Rule[] => [
  { key: `admin-login:${email}`, limit: 5, windowMs: WINDOW },
  { key: `admin-login-ip:${ip}`, limit: 20, windowMs: WINDOW },
];

const LoginBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
  code: z.string().min(1).max(20),
});

@Controller('api/admin/auth')
export class AdminAuthController {
  constructor(
    private readonly sessions: AdminSessionService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(LoginBody)) b: z.infer<typeof LoginBody>) {
    const email = normalizeEmail(b.email);
    const rules = adminLoginRules(email, req.ip ?? 'unknown');
    const wait = this.limiter.retryAfter(rules);
    if (wait) throw apiError(429, 'too_many_attempts', { retry_after: wait });
    const r = await checkLogin(email, b.password, b.code);
    if (!r.ok) {
      this.limiter.hit(rules);
      await audit('login_failed', r.adminId, { email }, req);
      throw apiError(401, 'invalid_credentials');
    }
    this.limiter.clear([rules[0]!]);
    await this.sessions.create(req, res, r.id);
    await audit('login', r.id, {}, req);
    return { email: r.email };
  }

  @Get('me')
  @UseGuards(AdminGuard)
  me(@CurrentAdmin() admin: CurrentAdminInfo) {
    return { email: admin.email };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const admin = await this.sessions.load(req);
    await this.sessions.destroy(req, res);
    if (admin) await audit('logout', admin.id, {}, req);
    return { ok: true };
  }
}
