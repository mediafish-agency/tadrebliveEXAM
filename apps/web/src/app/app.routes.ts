import type { Routes } from '@angular/router';
import { loggedIn } from './core/session';

/** Under <base href="/learn/">. */
export const routes: Routes = [
  { path: 'login', title: 'تدريب لايف', loadComponent: () => import('./identity/login.page').then((m) => m.LoginPage) },
  { path: 'register', title: 'تدريب لايف', loadComponent: () => import('./identity/register/register.page').then((m) => m.RegisterPage) },
  { path: 'forgot', title: 'تدريب لايف', loadComponent: () => import('./identity/forgot.page').then((m) => m.ForgotPage) },
  { path: 'account', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./identity/account.page').then((m) => m.AccountPage) },
  { path: 'categories', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./learn/categories.page').then((m) => m.CategoriesPage) },
  { path: 'categories/:id', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./learn/categories.page').then((m) => m.CategoriesPage) },
  { path: 'courses', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./learn/my-courses.page').then((m) => m.MyCoursesPage) },
  { path: 'courses/:id', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./learn/course.page').then((m) => m.CoursePage) },
  { path: 'courses/:id/contents', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./learn/course-index.page').then((m) => m.CourseIndexPage) },
  // the app's cart page (APP cart/pages/cart-summary); the same panel as the header's drawer
  { path: 'cart', title: 'تدريب لايف', canActivate: [loggedIn], data: { full: true }, loadComponent: () => import('./cart/cart-panel').then((m) => m.CartPanel) },
  // the app's checkout page (APP cart/pages/checkout)
  { path: 'cart/checkout', title: 'تدريب لايف', canActivate: [loggedIn], loadComponent: () => import('./cart/checkout.page').then((m) => m.CheckoutPage) },
  { path: '**', redirectTo: 'categories' },
];
