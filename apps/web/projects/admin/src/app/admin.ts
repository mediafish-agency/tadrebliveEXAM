import { HttpClient, HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { catchError, firstValueFrom, throwError } from 'rxjs';

/** The BFF's error codes the admin site has words for (projects/admin/public/i18n); anything else is `unknown`. */
export const ADMIN_ERRORS: ReadonlySet<string> = new Set([
  'invalid_credentials', 'too_many_attempts', 'validation', 'network', 'admin_login_required', 'bad_origin',
  'course_not_offered', 'slug_taken', 'order_mismatch', 'not_found', 'upstream_unavailable',
]);

/** Who is logged in, from GET /api/admin/auth/me (the session is the BFF's httpOnly `exam_admin` cookie). */
@Injectable({ providedIn: 'root' })
export class AdminSession {
  private http = inject(HttpClient);
  /** undefined = not asked yet */
  readonly email = signal<string | null | undefined>(undefined);

  async load(): Promise<string | null> {
    if (this.email() === undefined) {
      const me = await firstValueFrom(this.http.get<{ email: string }>('/api/admin/auth/me')).catch(() => null);
      this.email.set(me?.email ?? null);
    }
    return this.email() ?? null;
  }
}

export const adminLoggedIn: CanActivateFn = async () => {
  const session = inject(AdminSession);
  const router = inject(Router);
  return (await session.load()) ? true : router.createUrlTree(['/login']);
};

/** A session that ended (8 h idle, 24 h, disabled, reset) sends the admin back to the login screen. */
export const sessionEndedInterceptor: HttpInterceptorFn = (req, next) => {
  const session = inject(AdminSession);
  const router = inject(Router);
  return next(req).pipe(
    catchError((e: unknown) => {
      if (e instanceof HttpErrorResponse && e.status === 401 && (e.error as { code?: unknown } | null)?.code === 'admin_login_required' && session.email()) {
        session.email.set(null);
        void router.navigateByUrl('/login');
      }
      return throwError(() => e);
    }),
  );
};
