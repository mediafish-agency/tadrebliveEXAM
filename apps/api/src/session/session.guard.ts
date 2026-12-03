import { type CanActivate, createParamDecorator, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { apiError } from '../core/http/errors.js';
import { type ExamSession, SessionService } from './session.service.js';

type WithSession = Request & { examSession?: ExamSession };

/** A logged-in session (a Moodle user) is required; it is attached to the request for @CurrentSession(). */
@Injectable()
export class LoggedInGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<WithSession>();
    const s = await this.sessions.load(req);
    if (!s?.moodleUserId) throw apiError(401, 'login_required');
    req.examSession = s;
    return true;
  }
}

export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext): ExamSession => {
  const s = ctx.switchToHttp().getRequest<WithSession>().examSession;
  if (!s) throw new Error('CurrentSession without LoggedInGuard');
  return s;
});
