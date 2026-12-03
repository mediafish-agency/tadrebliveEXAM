// Copied from ECMS Pro apps/web/src/app/features/admin/content/content.routes.ts (commit 22554e87), changed: exam: the page editor, the pages list and the media library (no posts or globals screens yet); behind adminLoggedIn (app.routes.ts), no permissions.
import type { CanDeactivateFn, Routes } from '@angular/router';
import { platformEditorProviders } from './platform-editor-api';

/** A routed editor that saves what is pending (and asks when it cannot) before the route changes. */
export interface LeavableEditor {
  canLeave(): boolean | Promise<boolean>;
}

/** canDeactivate of the page editor: its autosave gets a last chance before the editor closes. */
export const leaveEditorGuard: CanDeactivateFn<LeavableEditor> = (editor) => editor?.canLeave?.() ?? true;

/**
 * /content/* — the CMS. The page editor takes the whole width; every other screen sits in the content layout with
 * its own menu. Every screen is its own lazy chunk: nothing here reaches the initial bundle.
 */
export const CONTENT_ROUTES: Routes = [
  {
    path: '',
    providers: [...platformEditorProviders()],
    children: [
      {
        path: 'pages/:id', canDeactivate: [leaveEditorGuard],
        loadComponent: () => import('./page-edit.page').then((m) => m.CmsPageEditPage),
      },
      {
        path: '',
        loadComponent: () => import('./content-layout').then((m) => m.ContentLayout),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'pages' },
          { path: 'pages', loadComponent: () => import('./pages.page').then((m) => m.CmsPagesPage) },
          { path: 'media', loadComponent: () => import('./media.page').then((m) => m.CmsMediaPage) },
          { path: '**', redirectTo: 'pages' },
        ],
      },
    ],
  },
];
