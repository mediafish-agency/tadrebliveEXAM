import { DOCUMENT, DestroyRef, ElementRef, inject } from '@angular/core';

/**
 * Arabic-Indic (٠-٩) and Persian (۰-۹) digits and the Arabic separators → ASCII; bidi controls dropped (a number
 * copied from an Arabic screen still parses). From ECMS Pro packages/shared/src/eg/digits.ts (22554e87).
 */
export function toLatinDigits(input: string): string {
  return input
    .replace(/[‎‏؜⁦-⁩]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

const NON_LATIN_DIGIT = /[٠-٩۰-۹٫٬]/;

/**
 * Arabic-Indic digits from an Arabic phone keyboard → Latin digits BEFORE Taiga's Maskito masks see them (the phone
 * mask drops them otherwise; the app accepts them: APP credentials.ts normalizeDigits). Listens to `beforeinput` in the
 * capture phase on the host, cancels the insertion and re-inserts the converted text (typing and paste). Call from a
 * component constructor. From ECMS Pro shared/forms/latin-digits.ts (22554e87).
 */
export function useLatinDigits(): void {
  const el = inject(ElementRef).nativeElement as HTMLElement;
  const doc = inject(DOCUMENT);
  const handler = (e: Event) => {
    const ev = e as InputEvent;
    if (!(ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement)) return;
    const data = ev.data ?? ev.dataTransfer?.getData('text/plain') ?? null;
    if (!data || !NON_LATIN_DIGIT.test(data)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    // execCommand keeps the native undo stack and fires a fresh beforeinput/input pair with Latin digits
    doc.execCommand('insertText', false, toLatinDigits(data));
  };
  el.addEventListener('beforeinput', handler, { capture: true });
  inject(DestroyRef).onDestroy(() => el.removeEventListener('beforeinput', handler, { capture: true }));
}
