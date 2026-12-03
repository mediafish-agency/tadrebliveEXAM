import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiRoot } from '@taiga-ui/core';
import { I18nService } from './core/i18n';

@Component({
  selector: 'exam-root',
  imports: [RouterOutlet, TranslocoPipe, TuiButton, TuiRoot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-root>
      <header class="top">
        <strong>{{ 'app.name' | transloco }}</strong>
        <button tuiButton type="button" appearance="flat" size="s" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'" (click)="i18n.toggle()">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
      </header>
      <router-outlet />
    </tui-root>
  `,
  styles: `.top { position: absolute; inset-inline: 0; inset-block-start: 0; display: flex; justify-content: space-between; align-items: center; padding: .75rem 1rem; }`,
})
export class App {
  protected readonly i18n = inject(I18nService);
}
