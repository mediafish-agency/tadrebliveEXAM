import type { Routes } from '@angular/router';
import { adminLoggedIn } from './admin';

/** The courses on the site and the site's pages (CMS, 03 D10). */
export const routes: Routes = [
  { path: 'login', title: 'إدارة تدريب لايف', loadComponent: () => import('./login.page').then((m) => m.LoginPage) },
  { path: 'courses', title: 'إدارة تدريب لايف', canActivate: [adminLoggedIn], loadComponent: () => import('./courses.page').then((m) => m.CoursesPage) },
  { path: 'content', title: 'إدارة تدريب لايف', canActivate: [adminLoggedIn], loadChildren: () => import('./features/admin/content/content.routes').then((m) => m.CONTENT_ROUTES) },
  { path: '**', redirectTo: 'courses' },
];
