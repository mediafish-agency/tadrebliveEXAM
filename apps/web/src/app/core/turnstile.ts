import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, type ElementRef, afterNextRender, inject, output, signal, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { I18nService } from './i18n';

interface TurnstileApi {
  render(el: HTMLElement, o: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let api: Promise<TurnstileApi> | null = null;
let siteKey: Promise<string | null> | null = null;

function loadApi(doc: Document): Promise<TurnstileApi> {
  return (api ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = doc.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => {
      const t = (doc.defaultView as (Window & { turnstile?: TurnstileApi }) | null)?.turnstile;
      if (t) resolve(t);
      else reject(new Error('turnstile'));
    };
    s.onerror = () => reject(new Error('turnstile'));
    doc.head.appendChild(s);
  }).catch((e: unknown) => {
    api = null; // the next widget tries again
    throw e;
  }));
}

/**
 * Cloudflare Turnstile (05 §3: before an OTP send, and for a login after 3 failures). Emits the token, null when it
 * expires or is used: a token is good for one BFF call, so the page calls reset() after every submit.
 */
@Component({
  selector: 'exam-turnstile',
  imports: [TranslocoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #box></div>
    @if (failed()) { <p class="exam-error" role="alert">{{ 'errors.turnstile_unavailable' | transloco }}</p> }
  `,
  styles: `:host { display: block; min-block-size: 65px; }`,
})
export class Turnstile {
  readonly token = output<string | null>();
  protected readonly failed = signal(false);
  private box = viewChild.required<ElementRef<HTMLElement>>('box');
  private widget: { t: TurnstileApi; id: string } | null = null;

  constructor() {
    const doc = inject(DOCUMENT);
    const http = inject(HttpClient);
    const lang = inject(I18nService).lang;
    let gone = false;
    inject(DestroyRef).onDestroy(() => {
      gone = true;
      if (this.widget) this.widget.t.remove(this.widget.id);
    });
    afterNextRender(async () => {
      try {
        siteKey ??= firstValueFrom(http.get<{ site_key: string | null }>('/api/auth/turnstile')).then((r) => r.site_key);
        const key = await siteKey;
        if (!key) throw new Error('no site key'); // TURNSTILE_SITE_KEY unset: Cloudflare's script is not loaded at all
        const t = await loadApi(doc);
        if (gone) return;
        const id = t.render(this.box().nativeElement, {
          sitekey: key,
          language: lang(),
          callback: (v: string) => this.token.emit(v),
          'expired-callback': () => this.token.emit(null),
          'error-callback': () => this.token.emit(null),
        });
        this.widget = { t, id };
      } catch {
        siteKey = null;
        this.failed.set(true);
      }
    });
  }

  reset(): void {
    this.token.emit(null);
    if (this.widget) this.widget.t.reset(this.widget.id);
  }
}
