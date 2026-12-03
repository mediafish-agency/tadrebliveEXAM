// Copied from ECMS Pro apps/web/src/app/core/feedback/toast.service.ts (commit 22554e87), changed: no live notification toasts (exam has no in-app notifications).
import { Injectable, inject } from '@angular/core';
import { TuiNotificationService } from '@taiga-ui/core';
import type { L } from '@exam/shared';
import { I18nService } from '../i18n/i18n.service';

/** The BFF's error body (apps/api core/http/errors.ts apiError: a code; the media upload adds its message). */
interface ApiError {
  code?: string;
  message?: L | string;
}

/** Notifications (Taiga UI). error() understands ApiError bodies ({code, message:{ar,en}}). */
@Injectable({ providedIn: 'root' })
export class Toast {
  private notify = inject(TuiNotificationService);
  private i18n = inject(I18nService);

  success(message: string) {
    this.notify.open(message, { appearance: 'positive', icon: '@tui.circle-check', autoClose: 2500 } as never).subscribe();
  }
  info(message: string) {
    this.notify.open(message, { appearance: 'info', icon: '@tui.info', autoClose: 3500 } as never).subscribe();
  }
  error(err: unknown, fallbackKey = 'errors.generic') {
    this.notify.open(this.message(err, fallbackKey), { appearance: 'negative', icon: '@tui.circle-alert', autoClose: 6000 } as never).subscribe();
  }

  /** Best human message for an HttpErrorResponse / ApiError. */
  message(err: unknown, fallbackKey = 'errors.generic'): string {
    const body = (err as { error?: ApiError })?.error ?? (err as ApiError);
    const m = body?.message;
    if (m && typeof m === 'object') return this.i18n.l(m);
    if (typeof m === 'string' && m) return m;
    if (body?.code) {
      const k = `errors.${body.code}`;
      const t = this.i18n.t(k);
      if (t && t !== k) return t;
    }
    return this.i18n.t(fallbackKey);
  }
}
