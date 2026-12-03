import type { Routes } from '@angular/router';
import { loggedIn } from './core/session';

/** Under <base href="/learn/">. The 9-step registration and the learning pages come in the next slices. */
export const routes: Routes = [
  { path: 'login', title: 'تدريب لايف', loadComponent: () => import('./identity/login.page').then((m) => m.LoginPage) },
  { path: 'forgot', title: 'تدريب لايف', loadComponent: () => import('./identity/forgot.page').then((m) => m.ForgotPage) },
  { path: 'account', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./identity/account.page').then((m) => m.AccountPage) },
  { path: '**', redirectTo: 'account' },
];
