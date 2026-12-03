import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import type { TuiCountryIsoCode } from '@taiga-ui/i18n';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { GenderField, type Opt, PhoneField, Pick } from './fields';
import { RegisterFlow } from './flow';
import { toPhone } from './rules';

/**
 * «معلومات ولي الأمر» (APP parent-account-information), when the education system needs a parent: names, gender,
 * mobile (not the account's) and relation (Odoo's list; the app's five when it cannot be loaded).
 */
@Component({
  selector: 'exam-reg-parent',
  imports: [FormsModule, GenderField, PhoneField, Pick, TranslocoPipe, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.parent_title' | transloco }}</h1>
      <p class="exam-warn">{{ 'register.parent_warning' | transloco }}</p>
      <tui-textfield>
        <label tuiLabel for="reg-parent-first">{{ 'register.parent_first_name' | transloco }}</label>
        <input tuiInput id="reg-parent-first" maxlength="100" [(ngModel)]="first" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      <tui-textfield>
        <label tuiLabel for="reg-parent-last">{{ 'register.parent_last_name' | transloco }}</label>
        <input tuiInput id="reg-parent-last" maxlength="100" [(ngModel)]="last" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      <exam-gender name="reg-parent-gender" [label]="'register.parent_gender' | transloco" [(value)]="gender" [disabled]="flow.busy()" />
      <exam-phone [label]="'register.parent_phone' | transloco" [(phone)]="phone" [(country)]="country" [disabled]="flow.busy()" />
      <exam-pick [label]="'register.relation' | transloco" [options]="relations()" [(value)]="relation" [disabled]="flow.busy()" />
      @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
})
export class ParentStep {
  protected readonly flow = inject(RegisterFlow);
  private readonly t = inject(TranslocoService);
  private readonly start = (this.flow.sent.parent_information ?? this.flow.saved().saved_parent_info ?? {}) as Partial<Record<string, string>>;
  protected readonly first = signal(this.start['first_name'] ?? '');
  protected readonly last = signal(this.start['last_name'] ?? '');
  protected readonly gender = signal(this.start['gender'] ?? '');
  protected readonly phone = signal(this.start['phone_e164'] ?? '');
  protected readonly country = signal((this.start['phone_country_code'] || 'EG') as TuiCountryIsoCode);
  protected readonly relation = signal<string | number | null>(this.start['relation'] || null);
  /** APP parent-account-information.ts FALLBACK_RELATIONS, until Odoo's list arrives */
  protected readonly relations = signal<Opt[]>([
    { value: 'father', name: this.t.translate('register.relation_father') },
    { value: 'mother', name: this.t.translate('register.relation_mother') },
    { value: 'guardian', name: this.t.translate('register.relation_guardian') },
    { value: 'sibling', name: this.t.translate('register.relation_sibling') },
    { value: 'other', name: this.t.translate('register.relation_other') },
  ]);
  private readonly value = computed(() => toPhone(this.phone(), this.country()));
  protected readonly tried = signal(false);
  protected readonly problem = computed(() => {
    if (!this.first().trim()) return 'register.parent_first_required';
    if (!this.last().trim()) return 'register.parent_last_required';
    if (!this.gender()) return 'register.parent_gender_required';
    if (!this.phone()) return 'register.parent_phone_required';
    const p = this.value();
    if (!p) return 'register.phone_invalid';
    if (p.phone_e164 === this.flow.phone) return 'register.parent_phone_same';
    return this.relation() === null ? 'register.relation_required' : null;
  });

  constructor() {
    this.flow.lookup<{ options?: { code?: string; name?: string }[] }>('relations').then((r) => {
      const list = (r.options ?? []).filter((o) => o.code).map((o) => ({ value: o.code!, name: o.name || o.code! }));
      if (list.length) this.relations.set(list);
    }, () => undefined);
  }

  protected submit(): Promise<boolean> | void {
    this.tried.set(true);
    const p = this.value();
    if (this.problem() || !p) return;
    this.flow.parentPhone = p.phone_e164;
    return this.flow.save('parent_information', {
      first_name: this.first().trim(), last_name: this.last().trim(), gender: this.gender(), relation: String(this.relation()), ...p,
    });
  }
}

/** The app crops to a square; Odoo sends it to Moodle as profile.jpg, so a 512 px JPEG keeps it small. */
async function squareJpeg(file: File, size = 512): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(size, side);
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  img.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** «الصورة الشخصية» (APP account-user-image), optional. */
@Component({
  selector: 'exam-reg-image',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.image_title' | transloco }}</h1>
      <p class="exam-muted">{{ 'register.image_optional' | transloco }}</p>
      @if (picture(); as src) {
        <img class="avatar" [src]="src" [alt]="'register.image_preview' | transloco" width="160" height="160" />
      } @else if (hadImage) {
        <p class="exam-muted">{{ 'register.image_saved' | transloco }}</p>
      }
      <input #file type="file" accept="image/*" hidden (change)="pick($event)" />
      <button tuiButton type="button" appearance="secondary" [disabled]="flow.busy()" (click)="file.click()">{{ 'register.choose_photo' | transloco }}</button>
      @if (failed()) { <p class="exam-error" role="alert">{{ 'register.image_failed' | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
  styles: `.avatar { justify-self: center; inline-size: 10rem; block-size: 10rem; border-radius: 50%; object-fit: cover; }`,
})
export class ImageStep {
  protected readonly flow = inject(RegisterFlow);
  private readonly sentB64 = String(this.flow.sent.user_image?.['user_image_base64'] ?? '');
  protected readonly picture = signal(this.sentB64 ? `data:image/jpeg;base64,${this.sentB64}` : null);
  protected readonly hadImage = !!this.flow.saved().saved_user_image?.has_image;
  protected readonly failed = signal(false);

  protected async pick(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again
    if (!file) return;
    try {
      this.picture.set(await squareJpeg(file));
      this.failed.set(false);
    } catch {
      this.failed.set(true); // not an image the browser can read
    }
  }

  protected submit(): Promise<boolean> | void {
    const url = this.picture();
    // nothing new: keep the picture saved earlier (Odoo would erase it on an empty one)
    if (!url && this.hadImage) return this.flow.go('more_contact');
    return this.flow.save('user_image', { user_image_base64: url ? url.slice(url.indexOf(',') + 1) : '' });
  }
}
