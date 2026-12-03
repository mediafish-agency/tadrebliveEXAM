// Copied from ECMS Pro apps/web/src/app/shared/site-editor/preview-pane.ts (commit 22554e87), unchanged.
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import { TID, type Lang, type PreviewFromFrame } from '@exam/shared';
import {
  PREVIEW_DEVICES, PreviewPointer, acceptPreviewMessage, fittingDevice, isPreviewUrl, postToFrame, previewSrc, type PreviewDevice, type PreviewTokenKeeper,
} from './preview';

const DEVICE_ICON: Record<PreviewDevice, string> = { 390: '@tui.smartphone', 768: '@tui.tablet', 1280: '@tui.monitor' };

/**
 * The live preview (docs/SAAS-DESIGN.md §1.4 item 7): the sandboxed iframe of `/__preview/<token>` at a device width
 * (390 / 768 / 1280, scaled down to fit the pane), in Arabic or English. It reloads after every save with the scroll
 * position kept (#y=), takes clicks on sections (`select`) and scroll positions from the frame — only messages from
 * THIS iframe's window that match the shared schema — and tells the frame which section to highlight and scroll to.
 * The frame is sandboxed twice (the API's CSP and the `sandbox` attribute, never allow-same-origin): an opaque origin
 * that can reach neither the /admin session nor the API.
 */
@Component({
  selector: 'ecms-preview-pane',
  imports: [TranslocoPipe, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiSegmented],
  template: `
    <div class="bar">
      <tui-segmented size="s" [activeItemIndex]="devices.indexOf(device())" (activeItemIndexChange)="pickDevice(devices[$event]!)"
                     [attr.aria-label]="'cms.preview.device' | transloco">
        @for (d of devices; track d) {
          <button type="button" [attr.data-testid]="TID.cms.device(d)" [tuiHint]="('cms.preview.devices.' + d) | transloco">
            <tui-icon [icon]="deviceIcon[d]" /><span class="sr">{{ ('cms.preview.devices.' + d) | transloco }}</span>
          </button>
        }
      </tui-segmented>
      <tui-segmented size="s" [activeItemIndex]="lang() === 'ar' ? 0 : 1" (activeItemIndexChange)="langChange.emit($event === 0 ? 'ar' : 'en')"
                     [attr.aria-label]="'cms.preview.language' | transloco">
        <button type="button" [attr.data-testid]="TID.cms.previewLang('ar')">العربية</button>
        <button type="button" [attr.data-testid]="TID.cms.previewLang('en')" [disabled]="!englishOffered()">English</button>
      </tui-segmented>
      <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.refresh-cw" [tuiHint]="'cms.preview.reload' | transloco"
              (click)="manual.set(manual() + 1)">{{ 'cms.preview.reload' | transloco }}</button>
    </div>
    <div class="stage" #stage>
      @if (frameSrc(); as src) {
        <tui-loader class="loader" [loading]="loading()" [overlay]="true" [style.inline-size.px]="device() * scale()" [style.block-size.px]="stageH()">
          <iframe #frame class="frame" [src]="src" [title]="'cms.preview.title' | transloco" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer"
                  loading="eager" [attr.data-testid]="TID.cms.preview" [style.inline-size.px]="device()" [style.block-size.px]="stageH() / scale()"
                  [style.transform]="'scale(' + scale() + ')'" (load)="onLoad()"></iframe>
        </tui-loader>
      } @else if (keeper().failed()) {
        <p class="msg bad"><tui-icon icon="@tui.cloud-off" />{{ 'cms.preview.unavailable' | transloco }}</p>
      } @else {
        <p class="msg"><tui-icon icon="@tui.loader" />{{ 'common.loading' | transloco }}</p>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-block-size: 0; block-size: 100%; }
    .bar { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: var(--ecms-space-2); padding: var(--ecms-space-2); }
    .bar tui-icon { font-size: 16px; }
    .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .stage { flex: 1; min-block-size: 0; display: flex; justify-content: center; overflow: hidden; padding-block-end: var(--ecms-space-2); }
    .loader { display: block; border-radius: var(--ecms-radius-m); box-shadow: var(--ecms-elevation-2); overflow: hidden; background: #fff; }
    .frame { display: block; border: 0; transform-origin: 0 0; background: #fff; }
    :host-context([dir='rtl']) .frame { transform-origin: 100% 0; }
    .msg { display: flex; align-items: center; gap: var(--ecms-space-2); align-self: center; color: var(--ecms-text-2); }
    .msg.bad { color: var(--ecms-bad); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PreviewPane {
  protected readonly TID = TID;
  protected readonly devices = PREVIEW_DEVICES;
  protected readonly deviceIcon = DEVICE_ICON;
  readonly keeper = input.required<PreviewTokenKeeper>();
  /** bumped by the editor after every save / restore */
  readonly reload = input(0);
  readonly lang = input<Lang>('ar');
  readonly englishOffered = input(true);
  /** the last scroll position the frame reported (read when reloading) */
  readonly scrollY = input(0);
  readonly selectedId = input<string | null>(null);
  readonly langChange = output<Lang>();
  /** a click on a section in the frame (not `select`: a DOM event name) */
  readonly sectionSelect = output<string>();
  readonly scrolled = output<number>();
  readonly link = output<string>();
  readonly device = signal<PreviewDevice>(1280);
  /** the owner picked a device: the pane no longer chooses one for its width */
  private devicePicked = false;

  private readonly sanitizer = inject(DomSanitizer);
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  protected readonly loading = signal(true);
  protected readonly manual = signal(0);
  private readonly stageW = signal(0);
  protected readonly stageH = signal(0);
  /** the device width scaled down to the pane (never up) */
  protected readonly scale = computed(() => (this.stageW() ? Math.min(1, this.stageW() / this.device()) : 1));
  private readonly hasUrl = computed(() => !!this.keeper().url());
  /** highlight / scroll-to commands: a reload keeps the owner's scroll position, a new selection scrolls to it */
  private readonly pointer = new PreviewPointer((msg) => postToFrame(this.frame()?.nativeElement.contentWindow, msg));

  /** a new URL only when the editor asks for a reload (a fresh token alone never reloads the frame) */
  protected readonly frameSrc = computed<SafeResourceUrl | null>(() => {
    if (!this.hasUrl()) return null;
    const n = this.reload() + this.manual();
    const lang = this.lang();
    return untracked(() => {
      const url = this.keeper().url()!;
      // only our own preview route may ever be framed
      if (!isPreviewUrl(url)) return null;
      return this.sanitizer.bypassSecurityTrustResourceUrl(previewSrc(url, { lang, reload: n, y: this.scrollY() }));
    });
  });

  constructor() {
    const destroy = inject(DestroyRef);
    const onMessage = (e: MessageEvent) => {
      const msg = acceptPreviewMessage(e, this.frame()?.nativeElement.contentWindow ?? null);
      if (msg) this.handle(msg);
    };
    window.addEventListener('message', onMessage);
    destroy.onDestroy(() => window.removeEventListener('message', onMessage));

    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      this.stageW.set(Math.max(0, entry.contentRect.width - 16));
      this.stageH.set(Math.max(240, entry.contentRect.height));
      if (!this.devicePicked && this.stageW()) this.device.set(fittingDevice(this.stageW()));
    });
    effect((onCleanup) => {
      const el = this.stage().nativeElement;
      ro.observe(el);
      onCleanup(() => ro.unobserve(el));
    });
    destroy.onDestroy(() => ro.disconnect());

    // a reload shows the loader until the frame's load event
    effect(() => {
      this.frameSrc();
      untracked(() => {
        this.loading.set(true);
        this.pointer.reloading();
      });
    });
    // the editor's selection → the frame highlights it (and scrolls to it when it is a new selection)
    effect(() => {
      const id = this.selectedId();
      untracked(() => this.pointer.select(id));
    });
  }

  protected onLoad(): void {
    this.loading.set(false);
    this.pointer.rendered(this.selectedId());
  }

  protected pickDevice(d: PreviewDevice): void {
    this.devicePicked = true;
    this.device.set(d);
  }

  private handle(msg: PreviewFromFrame): void {
    switch (msg.type) {
      case 'ready':
        this.loading.set(false);
        this.pointer.rendered(this.selectedId());
        break;
      case 'select':
        this.pointer.clicked(msg.sectionId);
        this.sectionSelect.emit(msg.sectionId);
        break;
      case 'scroll':
        this.scrolled.emit(msg.y);
        break;
      case 'link':
        this.link.emit(msg.href);
        break;
    }
  }
}
