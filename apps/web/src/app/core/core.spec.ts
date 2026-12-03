import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { HttpErrorResponse, HttpRequest, type HttpEvent, type HttpHandlerFn } from '@angular/common/http';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { apiError, apiInterceptor, errorParams } from './api';
import { otpDigits } from './otp-input';

const bff = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe('apiInterceptor', () => {
  it('adds X-Exam: 1 to BFF calls only (apps/api csrf.guard.ts)', () => {
    const seen: HttpRequest<unknown>[] = [];
    const next: HttpHandlerFn = (r) => {
      seen.push(r);
      return of({} as HttpEvent<unknown>);
    };
    apiInterceptor(new HttpRequest('POST', '/api/auth/login', {}), next).subscribe();
    apiInterceptor(new HttpRequest('GET', 'i18n/ar.json'), next).subscribe();
    expect(seen[0]!.headers.get('X-Exam')).toBe('1');
    expect(seen[1]!.headers.has('X-Exam')).toBe(false);
  });
});

describe('apiError', () => {
  it('reads the BFF code and details', () => {
    const e = apiError(bff(429, { statusCode: 429, code: 'too_many_attempts', details: { retry_after: 61 } }));
    expect(e).toEqual({ key: 'errors.too_many_attempts', code: 'too_many_attempts', details: { retry_after: 61 } });
    expect(errorParams(e)).toEqual({ minutes: 2 });
  });

  it('keeps an unknown code but shows the generic text', () => {
    expect(apiError(bff(400, { code: 'cart_busy' }))).toMatchObject({ key: 'errors.unknown', code: 'cart_busy' });
  });

  it('names a dropped connection and a bare 429', () => {
    expect(apiError(bff(0, null)).key).toBe('errors.network');
    expect(apiError(bff(429, { statusCode: 429, message: 'ThrottlerException' })).key).toBe('errors.too_many_attempts');
    expect(apiError(new Error('x')).key).toBe('errors.network');
  });
});

describe('otpDigits', () => {
  it('reads Arabic digits and drops the rest, 6 at most', () => {
    expect(otpDigits('١٢٣ 456 789')).toBe('123456');
    expect(otpDigits('code: 12-34')).toBe('1234');
  });
});
