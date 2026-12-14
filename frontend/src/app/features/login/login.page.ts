import { ChangeDetectionStrategy, Component, ElementRef, NgZone, OnInit, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api } from '../../core/api';
import { Auth, errorText } from '../../core/auth';
import { SavingDots } from '../../shared/loader';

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
  imports: [FormsModule, SavingDots],
  template: `
    <main class="split">
      <section class="pitch">
        <div class="brand">
          <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="2" width="6" height="6" rx="1.5" fill="#fff"/><rect x="9" y="2" width="6" height="6" rx="1.5" fill="#fff" opacity=".55"/><rect x="16" y="2" width="6" height="6" rx="1.5" fill="#fff" opacity=".25"/><rect x="2" y="9" width="6" height="6" rx="1.5" fill="#fff" opacity=".55"/><rect x="9" y="9" width="6" height="6" rx="1.5" fill="#e8251a"/><rect x="2" y="16" width="6" height="6" rx="1.5" fill="#fff" opacity=".25"/></svg>
          Prep tracker</div>
        <div class="grid" aria-hidden="true">
          @for (o of cells; track $index) { <span [style.opacity]="o" [class.hot]="$index === 31"></span> }
        </div>
        <div>
          <p class="big">Log the hours. Tick the topics. Revise before you forget.</p>
          <p class="sub">A daily tracker for interview prep: time per track, a plan board with due dates, and a spaced-repetition revision queue.</p>
        </div>
      </section>
      <section class="form">
        <div class="box">
          <h1>Sign in</h1>
          <p class="lead">Your plans, daily logs and revision cards are saved to your account.</p>
          @if (error()) { <p class="alert">{{ error() }}</p> }
          <div #gbtn class="gbtn" [class.hidden]="busy()"></div>
          @if (busy()) {
            <button type="button" class="btn pri wait" disabled><app-saving-dots /> Signing you in</button>
          } @else if (!googleReady() && !devLogin() && !error()) {
            <button type="button" class="btn pri wait" disabled><app-saving-dots /> Loading sign-in</button>
          }
          <p class="note">We only read your name, email and profile picture.</p>
          @if (devLogin()) {
            <form class="stack dev" (ngSubmit)="dev()">
              <div class="or"><span>or use a dev account</span></div>
              <label class="lab">Email<input class="in" type="email" name="email" [(ngModel)]="email" required autocomplete="email"></label>
              <button class="btn" type="submit" [disabled]="busy() || !email">Continue</button>
            </form>
          }
          <div class="steps">
            <div><span>1</span>Start from the GenAI interview prep template or a blank plan.</div>
            <div><span>2</span>Log minutes per track each day and tick topics off the board.</div>
            <div><span>3</span>Revise on your revision days. Finished topics come back at growing gaps, shorter each time.</div>
          </div>
        </div>
      </section>
    </main>
  `,
  styles: `
    .split{display:flex;flex-wrap:wrap;min-height:100svh}
    .pitch{flex:1 1 560px;background:#0e1012;color:#fff;padding:48px 56px;display:flex;flex-direction:column;justify-content:space-between;gap:40px}
    .brand{display:flex;align-items:center;gap:10px;font:700 22px var(--display);letter-spacing:-.02em}
    .grid{display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:7px;max-width:600px}
    .grid span{aspect-ratio:1;border-radius:5px;background:#fff}
    .grid span.hot{background:#e8251a;opacity:1!important}
    .big{font:600 44px/1.08 var(--display);letter-spacing:-.02em;max-width:560px}
    .sub{margin-top:16px;color:#b3bac0;font-size:16px;max-width:480px}
    .form{flex:1 1 480px;display:grid;place-items:center;padding:48px 24px;background:var(--bg)}
    .box{width:100%;max-width:380px;display:flex;flex-direction:column;gap:18px}
    h1{font-size:40px}
    .lead{margin:0;font-size:16px}
    .gbtn{min-height:44px;display:flex;justify-content:center}
    .gbtn:empty{display:none}
    .hidden{display:none}
    .wait{height:48px;font-size:16px;border-radius:8px;opacity:1}
    .note{font-size:13px;color:var(--mute);text-align:center}
    .or{display:flex;align-items:center;gap:10px;color:var(--mute);font-size:13px}
    .or::before,.or::after{content:"";flex:1;border-top:1px solid var(--line)}
    .steps{border-top:1px solid var(--line2);padding-top:18px;display:grid;gap:10px}
    .steps div{display:flex;gap:12px;align-items:flex-start;font-size:14px;color:var(--mute)}
    .steps span{flex:none;width:28px;height:28px;border-radius:6px;background:var(--panel2);display:grid;place-items:center;font-size:13px;font-weight:600;color:var(--ink)}
    @media(max-width:820px){.pitch{padding:32px 24px}.grid{display:none}.big{font-size:32px}}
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
  readonly cells = Array.from({ length: 70 }, (_, i) => [0.12, 0.35, 0.7, 1, 0.55, 0.2, 0.9][(i * 5 + (i >> 3)) % 7]);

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
        g.accounts.id.renderButton(this.gbtn().nativeElement, { theme: 'filled_black', size: 'large', width: 380, text: 'continue_with', shape: 'rectangular' });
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
