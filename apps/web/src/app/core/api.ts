import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';

/** Every BFF call carries `X-Exam: 1` (apps/api core/http/csrf.guard.ts; the session is a same-origin cookie). */
export const apiInterceptor: HttpInterceptorFn = (req, next) =>
  next(req.url.startsWith('/api/') ? req.clone({ setHeaders: { 'X-Exam': '1' } }) : req);

/** The BFF's error codes this app has words for (apps/api core/http/errors.ts apiError); anything else is `unknown`. */
const KNOWN = new Set([
  'invalid_credentials', 'too_many_attempts', 'device_not_allowed', 'turnstile_required', 'turnstile_failed',
  'flow_expired', 'rejected', 'not_found', 'conflict', 'upstream_unavailable', 'upstream_in_doubt', 'upstream_error',
  'moodle_login_failed', 'login_required', 'validation', 'network',
]);

export interface ApiError {
  /** a key of `errors.*` in public/i18n */
  key: string;
  code: string;
  details: Record<string, unknown>;
}

/** `known`: the codes the calling app has words for (the admin site has its own). */
export function apiError(e: unknown, known: ReadonlySet<string> = KNOWN): ApiError {
  const res = e instanceof HttpErrorResponse ? e : null;
  const body = (res?.error ?? null) as { code?: unknown; details?: unknown } | null;
  let code = typeof body?.code === 'string' ? body.code : null;
  // no BFF body: the network (status 0), Nest's own throttler (429) or a proxy page
  code ??= !res || res.status === 0 ? 'network' : res.status === 429 ? 'too_many_attempts' : 'unknown';
  const details = body?.details && typeof body.details === 'object' ? (body.details as Record<string, unknown>) : {};
  return { key: `errors.${known.has(code) ? code : 'unknown'}`, code, details };
}

/** Transloco params of an error: the wait of a lock in whole minutes. */
export function errorParams(e: ApiError): Record<string, unknown> {
  const s = Number(e.details['retry_after']);
  return { minutes: Number.isFinite(s) && s > 0 ? Math.ceil(s / 60) : 15 };
}
