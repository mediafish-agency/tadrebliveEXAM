import type { Routes } from '@angular/router';
import { adminLoggedIn } from './admin';

/** The site's pages and settings (CMS, 03 D10) come in the next slice. */
export const routes: Routes = [
  { path: 'login', title: 'إدارة تدريب لايف', loadComponent: () => import('./login.page').then((m) => m.LoginPage) },
  { path: 'courses', title: 'إدارة تدريب لايف', canActivate: [adminLoggedIn], loadComponent: () => import('./courses.page').then((m) => m.CoursesPage) },
  { path: '**', redirectTo: 'courses' },
];
