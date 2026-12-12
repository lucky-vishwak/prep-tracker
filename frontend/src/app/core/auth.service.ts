import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService } from './api.service';
import { TokenOut, User } from './models';

const TOKEN_KEY = 'prep.token';
const USER_KEY = 'prep.user';

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);
  private router = inject(Router);

  readonly token = signal<string | null>(read(TOKEN_KEY));
  readonly user = signal<User | null>(JSON.parse(read(USER_KEY) ?? 'null'));
  readonly signedIn = computed(() => !!this.token());

  async loginWithGoogle(credential: string) {
    this.store(await this.api.googleLogin(credential));
  }

  async devLogin(email: string, name: string) {
    this.store(await this.api.devLogin(email, name));
  }

  logout(navigate = true) {
    this.token.set(null);
    this.user.set(null);
    try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* ignore */ }
    if (navigate) this.router.navigate(['/login']);
  }

  private store(res: TokenOut) {
    this.token.set(res.access_token);
    this.user.set(res.user);
    try {
      localStorage.setItem(TOKEN_KEY, res.access_token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    } catch { /* ignore */ }
  }
}
