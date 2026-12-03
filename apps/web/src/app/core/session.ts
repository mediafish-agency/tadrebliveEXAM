import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

export interface User {
  id: number;
  fullname: string;
}

/** Who is logged in, from GET /api/auth/me (the session itself is the BFF's httpOnly cookie). */
@Injectable({ providedIn: 'root' })
export class Session {
  private http = inject(HttpClient);
  /** undefined = not asked yet */
  readonly user = signal<User | null | undefined>(undefined);

  async load(): Promise<User | null> {
    if (this.user() === undefined) {
      const me = await firstValueFrom(this.http.get<{ logged_in: boolean; user?: User }>('/api/auth/me')).catch(() => null);
      this.user.set(me?.logged_in && me.user ? me.user : null);
    }
    return this.user() ?? null;
  }
}

export const loggedIn: CanActivateFn = async () => {
  const session = inject(Session);
  const router = inject(Router);
  return (await session.load()) ? true : router.createUrlTree(['/login']);
};
