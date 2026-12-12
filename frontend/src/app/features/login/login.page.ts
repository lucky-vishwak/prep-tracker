import { ChangeDetectionStrategy, Component, ElementRef, NgZone, OnInit, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api } from '../../core/api';
import { Auth, errorText } from '../../core/auth';

interface GoogleId {
  accounts: { id: {
    initialize(o: { client_id: string; callback: (r: { credential: string }) => void }): void;
    renderButton(el: HTMLElement, o: Record<string, unknown>): void;
  } };
}
declare global { interface Window { google?: GoogleId } }

function loadGis(): Promise<GoogleId> {
  if (window.google) return Promise.resolve(window.google);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => (window.google ? resolve(window.google) : reject(new Error('Google sign-in failed to load')));
    s.onerror = () => reject(new Error('Google sign-in failed to load'));
    document.head.appendChild(s);
  });
}

@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <main class="split">
      <section class="pitch">
        <div class="brand">Prep tracker</div>
        <div>
          <h1>Plan the prep.<br>Log the hours.<br>Remember what you learned.</h1>
          <p class="lead">Build a study plan with tracks and topics, tick work off on the board and let the revision schedule bring old topics back before you forget them.</p>
        </div>
        <div class="grid" aria-hidden="true">
          @for (o of cells; track $index) { <span [style.opacity]="o" [class.hot]="$index === 33"></span> }
        </div>
      </section>
      <section class="form">
        <div class="box">
          <h2>Sign in</h2>
          <p class="muted">Your plans, logs and revision history stay with your account.</p>
          @if (error()) { <p class="alert">{{ error() }}</p> }
          <div #gbtn class="gbtn"></div>
          @if (!googleReady() && !devLogin()) { <p class="muted">Loading sign-in…</p> }
          @if (devLogin()) {
            <form class="stack dev" (ngSubmit)="dev()">
              <div class="or"><span>or use a dev account</span></div>
              <label class="lab">Email<input class="in" type="email" name="email" [(ngModel)]="email" required autocomplete="email"></label>
              <button class="btn pri" type="submit" [disabled]="busy() || !email">Continue</button>
            </form>
          }
        </div>
      </section>
    </main>
  `,
  styles: `
    .split{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);min-height:100svh}
    .pitch{background:#0e1012;color:#fff;padding:40px max(4vw,16px);display:flex;flex-direction:column;justify-content:space-between;gap:32px}
    .brand{font:700 19px var(--display)}
    h1{font-size:clamp(32px,4vw,52px);line-height:1.05}
    .pitch .lead{color:#c3cad0;font-size:17px;margin-top:18px}
    .grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:5px;max-width:520px}
    .grid span{aspect-ratio:1;border-radius:3px;background:#fff}
    .grid span.hot{background:var(--red);opacity:1!important}
    .form{display:grid;place-items:center;padding:40px 16px}
    .box{width:min(380px,100%);display:grid;gap:16px}
    .gbtn{min-height:44px}
    .or{display:flex;align-items:center;gap:10px;color:var(--mute);font-size:13px}
    .or::before,.or::after{content:"";flex:1;border-top:1px solid var(--line)}
    @media(max-width:820px){.split{grid-template-columns:minmax(0,1fr)}.pitch{min-height:auto}.grid{display:none}}
  `,
})
export class LoginPage implements OnInit {
  private api = inject(Api);
  private auth = inject(Auth);
  private router = inject(Router);
  private zone = inject(NgZone);
  private gbtn = viewChild.required<ElementRef<HTMLElement>>('gbtn');

  readonly error = signal('');
  readonly busy = signal(false);
  readonly googleReady = signal(false);
  readonly devLogin = signal(false);
  email = '';
  readonly cells = Array.from({ length: 48 }, (_, i) => [0.12, 0.35, 0.7, 1, 0.5, 0.2][(i * 7 + (i >> 3)) % 6]);

  async ngOnInit() {
    try {
      const cfg = await this.api.authConfig();
      this.devLogin.set(cfg.dev_login);
      if (cfg.google_client_id) {
        const g = await loadGis();
        g.accounts.id.initialize({
          client_id: cfg.google_client_id,
          callback: r => this.zone.run(() => this.finish(() => this.auth.loginWithGoogle(r.credential))),
        });
        g.accounts.id.renderButton(this.gbtn().nativeElement, { theme: 'outline', size: 'large', width: 320, text: 'continue_with' });
        this.googleReady.set(true);
      } else if (!cfg.dev_login) {
        this.error.set('Sign-in is not configured on the server.');
      }
    } catch (e) {
      this.error.set(e instanceof Error && !('status' in e) ? e.message : errorText(e));
    }
  }

  dev() { this.finish(() => this.auth.devLogin(this.email.trim())); }

  private async finish(login: () => Promise<void>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await login();
      await this.router.navigate(['/dashboard']);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
