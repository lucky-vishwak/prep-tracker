import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { Api } from './api';
import { TokenOut } from './models';

const TOKEN_KEY = 'prep.token';

function readToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

/** Holds the session token. Account data lives in the Session store. */
@Injectable({ providedIn: 'root' })
export class Auth {
  private api = inject(Api);
  private router = inject(Router);

  readonly token = signal<string | null>(readToken());
  readonly signedIn = computed(() => !!this.token());

  async loginWithGoogle(credential: string) { this.store(await this.api.googleLogin(credential)); }
  async devLogin(email: string) { this.store(await this.api.devLogin(email, email.split('@')[0])); }

  logout() {
    this.token.set(null);
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
    this.router.navigate(['/login']);
  }

  private store(res: TokenOut) {
    this.token.set(res.access_token);
    try { localStorage.setItem(TOKEN_KEY, res.access_token); } catch { /* storage unavailable */ }
  }
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(Auth);
  const token = auth.token();
  const authed = token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(authed).pipe(
    catchError((err: HttpErrorResponse) => {
      if (err.status === 401 && token) auth.logout();
      return throwError(() => err);
    }),
  );
};

export const authGuard: CanActivateFn = () =>
  inject(Auth).signedIn() ? true : inject(Router).createUrlTree(['/login']);

export const guestGuard: CanActivateFn = () =>
  inject(Auth).signedIn() ? inject(Router).createUrlTree(['/dashboard']) : true;

/** Turn an API error into a sentence for the UI. */
export function errorText(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Cannot reach the server. It may be waking up; try again in a moment.';
    const d = err.error?.detail;
    if (typeof d === 'string') return d;
    if (Array.isArray(d)) return d.map((x: { msg: string }) => x.msg.replace(/^Value error, /, '')).join('; ');
    return `Request failed (${err.status})`;
  }
  return 'Something went wrong';
}
