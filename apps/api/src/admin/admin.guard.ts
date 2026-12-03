import { type CanActivate, createParamDecorator, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { apiError } from '../core/http/errors.js';
import { setContextAdmin } from '../core/request-context.js';
import { AdminSessionService, type CurrentAdminInfo } from './admin-session.service.js';

type WithAdmin = Request & { examAdmin?: CurrentAdminInfo };

/** A logged-in admin is required; it is attached to the request for @CurrentAdmin(). */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessionService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<WithAdmin>();
    const admin = await this.sessions.load(req);
    if (!admin) throw apiError(401, 'admin_login_required');
    req.examAdmin = admin;
    setContextAdmin(admin.id);
    return true;
  }
}

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): CurrentAdminInfo => {
  const a = ctx.switchToHttp().getRequest<WithAdmin>().examAdmin;
  if (!a) throw new Error('CurrentAdmin without AdminGuard');
  return a;
});
