// Copied from ECMS Pro apps/web/src/app/features/admin/content/open-globals.ts (commit 22554e87), unchanged.
import { Injectable, inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import type { CmsGlobalKey } from '@exam/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { I18nService } from '../../../core/i18n/i18n.service';
import type { GlobalEditorState } from './global-editor.state';

/**
 * The global editors of the open /admin/content screen (provided once by content.routes.ts): what leaveGlobalsGuard
 * saves before the screen closes, and asks about when that fails.
 */
@Injectable()
export class OpenGlobalEditors {
  private readonly open = new Set<GlobalEditorState<CmsGlobalKey>>();

  add(state: GlobalEditorState<CmsGlobalKey>): void {
    this.open.add(state);
  }

  remove(state: GlobalEditorState<CmsGlobalKey>): void {
    this.open.delete(state);
  }

  /** Changes not stored yet in any open global. */
  unsaved(): boolean {
    return [...this.open].some((s) => s.saver.unsaved());
  }

  /** Save every pending change now: true when nothing unsaved is left. */
  async flushAll(): Promise<boolean> {
    const results = await Promise.all([...this.open].filter((s) => s.saver.unsaved()).map((s) => s.saver.flush()));
    return results.every(Boolean);
  }
}

/**
 * canDeactivate of the content screens: what a global screen has not saved yet is saved first; when that fails
 * (offline, refused) the owner is asked before the changes are lost — like the page and post editors.
 */
export const leaveGlobalsGuard: CanDeactivateFn<unknown> = async () => {
  const open = inject(OpenGlobalEditors, { optional: true });
  const confirm = inject(ConfirmService);
  const i18n = inject(I18nService);
  if (!open || (await open.flushAll())) return true;
  return confirm.ask({ title: i18n.t('cms.editor.leaveTitle'), message: i18n.t('cms.editor.leaveMessage'), danger: true, confirmText: i18n.t('cms.editor.leave') });
};
