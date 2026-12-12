import { AfterViewInit, Component, ElementRef, NgZone, OnInit, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { errorText } from '../core/auth.interceptor';

declare const google: any;

function loadGis(): Promise<void> {
  if (typeof google !== 'undefined' && google.accounts) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <main class="login">
      <section class="art" aria-hidden="true">
        <div class="mark">Prep tracker</div>
        <div class="cells">
          @for (c of cells; track $index) { <i [style.opacity]="c"></i> }
        </div>
        <p class="tag">Log the hours. Tick the topics.<br>Revise before you forget.</p>
      </section>
      <section class="panel">
        <div class="box">
          <h1>Sign in</h1>
          <p class="muted lead">Your plans, daily logs and revision queue are saved to your account.</p>
          <div #gbtn class="gbtn"></div>
          @if (!clientId() && configLoaded()) {
            <p class="muted">Google sign-in isn't configured. Set <code>GOOGLE_CLIENT_ID</code> in the backend's .env.</p>
          }
          @if (devLogin()) {
            <form class="dev" (ngSubmit)="dev()">
              <p class="muted">Development sign-in (ALLOW_DEV_LOGIN is on)</p>
              <input name="email" [(ngModel)]="email" type="email" placeholder="you@example.com" required>
              <button class="pri" type="submit" [disabled]="busy()">Continue without Google</button>
            </form>
          }
          @if (error()) { <p class="alert">{{ error() }}</p> }
        </div>
      </section>
    </main>
  `,
  styles: `
    .login{min-height:100vh;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)}
    .art{background:var(--ink);color:var(--bg);padding:48px max(5vw,24px);display:flex;flex-direction:column;justify-content:space-between;gap:32px}
    .mark{font:700 22px var(--display);letter-spacing:-.02em}
    .cells{display:grid;grid-template-columns:repeat(14,1fr);gap:6px;max-width:560px}
    .cells i{aspect-ratio:1;border-radius:3px;background:var(--bg)}
    .cells i:nth-child(23){background:var(--red);opacity:1!important}
    .tag{font:600 clamp(26px,3vw,40px)/1.1 var(--display);letter-spacing:-.02em;margin:0}
    .panel{display:grid;place-items:center;padding:40px max(5vw,20px)}
    .box{width:100%;max-width:380px;display:grid;gap:16px}
    .lead{font-size:15px;margin:0}
    .gbtn{min-height:44px}
    .dev{display:grid;gap:10px;border-top:1px solid var(--line);padding-top:16px}
    .dev p{margin:0}
    code{font-size:12px;background:var(--panel2);padding:1px 5px;border-radius:4px}
    @media(max-width:800px){.login{grid-template-columns:minmax(0,1fr)}.art{padding:28px 20px}.cells{grid-template-columns:repeat(14,1fr);gap:4px}.tag{font-size:24px}}
  `,
})
export class LoginPage implements OnInit, AfterViewInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private router = inject(Router);
  private zone = inject(NgZone);
  private gbtn = viewChild<ElementRef<HTMLDivElement>>('gbtn');

  clientId = signal('');
  devLogin = signal(false);
  configLoaded = signal(false);
  busy = signal(false);
  error = signal('');
  email = 'dev@example.com';

  // A fortnight-by-week sample pattern for the illustration.
  cells = Array.from({ length: 56 }, (_, i) => [0.12, 0.35, 0.7, 1, 0.55, 0.2, 0.9][(i * 5 + (i >> 3)) % 7]);

  async ngOnInit() {
    try {
      const cfg = await this.api.authConfig();
      this.clientId.set(cfg.google_client_id);
      this.devLogin.set(cfg.dev_login);
    } catch (e) {
      this.error.set(errorText(e));
    }
    this.configLoaded.set(true);
    this.renderGoogle();
  }

  ngAfterViewInit() { this.renderGoogle(); }

  private async renderGoogle() {
    const el = this.gbtn()?.nativeElement;
    if (!el || !this.clientId() || el.childElementCount) return;
    try {
      await loadGis();
      google.accounts.id.initialize({
        client_id: this.clientId(),
        callback: (r: { credential: string }) => this.zone.run(() => this.finish(this.auth.loginWithGoogle(r.credential))),
      });
      google.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'rectangular', text: 'continue_with', width: 320 });
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  dev() {
    this.finish(this.auth.devLogin(this.email, this.email.split('@')[0]));
  }

  private async finish(p: Promise<void>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await p;
      this.router.navigate(['/dashboard']);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
