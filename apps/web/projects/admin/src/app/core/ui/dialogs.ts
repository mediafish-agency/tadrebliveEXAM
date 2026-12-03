// Copied from ECMS Pro apps/web/src/app/core/ui/dialogs.ts (commit 22554e87), unchanged.
import { Injectable, Injector, inject, signal, type DestroyRef, type Type, type WritableSignal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TuiDialogService, type TuiDialogContext } from '@taiga-ui/core';
import { PolymorpheusComponent, injectContext } from '@taiga-ui/polymorpheus';
import { defer, firstValueFrom, of } from 'rxjs';

export type DialogSize = 's' | 'm' | 'l' | 'fullscreen' | 'page' | 'auto';

export interface DialogOpenOptions<D> {
  data?: D;
  /** dialog title (already translated) */
  label?: string;
  size?: DialogSize;
  /** Esc / overlay click closes (default true). Set false while a request is in flight, or use ctx.busy(). */
  dismissible?: boolean;
  /** show the × button (default true) */
  closable?: boolean;
  /** injector for component-scoped providers (default: the caller's root injector) */
  injector?: Injector;
  /** close the dialog (resolving null) when this is destroyed — e.g. the page that opened it */
  destroyRef?: DestroyRef;
}

/** Extra context field: while true, Esc / overlay / × do not close the dialog (see `dialogContext().busy`). */
interface EcmsDialogExtras {
  ecmsBusy?: WritableSignal<boolean>;
}

/**
 * App-wide dialog API on Taiga UI (replaces MatDialog).
 *   const result = await dialogs.open<Result, Data>(MyDialog, { data, label: i18n.t('…'), size: 'm' });
 * Resolves with the value passed to `ctx.close(value)`, or null when dismissed.
 */
@Injectable({ providedIn: 'root' })
export class EcmsDialogs {
  private readonly tui = inject(TuiDialogService);
  private readonly injector = inject(Injector);

  open<R = unknown, D = unknown>(component: Type<unknown>, opts: DialogOpenOptions<D> = {}): Promise<R | null> {
    const content = new PolymorpheusComponent(component, opts.injector ?? this.injector);
    const size = opts.size === 'auto' ? null : (opts.size ?? 'm');
    const busy = signal(false);
    // Evaluated on every Esc / overlay click / × click: a dialog with a request in flight stays open.
    const unlessBusy = defer(() => of(!busy()));
    const dialog$ = this.tui.open<R>(content, {
      data: opts.data as never,
      label: opts.label ?? '',
      size: size as never,
      dismissible: opts.dismissible === false ? false : unlessBusy,
      closable: opts.closable === false ? false : unlessBusy,
      ecmsBusy: busy,
    } as never);
    // unsubscribing closes a Taiga dialog
    return firstValueFrom(opts.destroyRef ? dialog$.pipe(takeUntilDestroyed(opts.destroyRef)) : dialog$, { defaultValue: null });
  }
}

/**
 * Inside a dialog component: `readonly ctx = dialogContext<Data, Result>();`
 *   ctx.data, ctx.close(r), ctx.dismiss(), ctx.busy(true|false) (blocks Esc/overlay/× while a request runs).
 */
export function dialogContext<D = undefined, R = void>() {
  const ctx = injectContext<TuiDialogContext<R, D> & EcmsDialogExtras>();
  return {
    get data(): D { return ctx.data as D; },
    close: (result: R) => ctx.completeWith(result),
    dismiss: () => ctx.$implicit.complete(),
    busy: (value: boolean) => ctx.ecmsBusy?.set(value),
    raw: ctx,
  };
}
