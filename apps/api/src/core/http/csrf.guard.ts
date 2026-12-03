/**
 * CSRF for the cookie session (05 §3): every request that is not GET/HEAD/OPTIONS must carry `X-Exam: 1` (a custom
 * header forces a CORS preflight, which a cross-site page cannot pass), and a present Origin must be PUBLIC_ORIGIN —
 * or ADMIN_ORIGIN for the admin site's routes (/api/admin/*, 03 D6): neither site can write through the other's
 * routes. The SameSite cookie is the second layer. Pattern from ECMS Pro `assertSameOriginApiCall` (auth/cookies.ts).
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { env } from '../../config/env.js';
import { apiError } from './errors.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function assertSameOrigin(req: Request, publicOrigin: string): void {
  if (SAFE.has(req.method)) return;
  if (req.header('x-exam') !== '1') throw apiError(403, 'csrf_header_missing');
  const origin = req.header('origin');
  if (origin !== undefined && origin !== publicOrigin) throw apiError(403, 'bad_origin');
}

@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    assertSameOrigin(req, req.path.startsWith('/api/admin/') ? env().ADMIN_ORIGIN : env().PUBLIC_ORIGIN);
    return true;
  }
}
