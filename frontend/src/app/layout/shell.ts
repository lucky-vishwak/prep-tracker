import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { Auth, errorText } from '../core/auth';
import { PlanWizardService } from '../core/plan-wizard.service';
import { AiRunService } from '../core/ai-run.service';
import { Session } from '../core/session';
import { PlanWizard } from '../features/plans/plan-wizard';
import { AppLoader } from '../shared/loader';

@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, PlanWizard, AppLoader],
  template: `
    <header class="nav">
      <div class="wrap bar-in">
        <a class="brand" routerLink="/dashboard">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="2" width="6" height="6" rx="1.5" fill="currentColor"/><rect x="9" y="2" width="6" height="6" rx="1.5" fill="currentColor" opacity=".55"/>
            <rect x="16" y="2" width="6" height="6" rx="1.5" fill="currentColor" opacity=".25"/><rect x="2" y="9" width="6" height="6" rx="1.5" fill="currentColor" opacity=".55"/>
            <rect x="9" y="9" width="6" height="6" rx="1.5" fill="var(--red)"/><rect x="2" y="16" width="6" height="6" rx="1.5" fill="currentColor" opacity=".25"/>
          </svg>
          Prep tracker
        </a>
        <button type="button" class="btn ghost icon-btn menu" [attr.aria-expanded]="navOpen()" aria-label="Menu" (click)="navOpen.set(!navOpen())">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
        </button>
        <nav aria-label="Main" [class.show]="navOpen()">
          <a routerLink="/dashboard" routerLinkActive="on">Dashboard</a>
          <a routerLink="/board" routerLinkActive="on">Plan board</a>
          <a routerLink="/revision" routerLinkActive="on">Revision
            @if (session.revisionBadge()) { <span class="badge" [attr.aria-label]="session.revisionBadge() + ' to revise today'">{{ session.revisionBadge() }}</span> }
          </a>
          <a routerLink="/plans" routerLinkActive="on">Plans</a>
        </nav>
        @if (aiChip(); as c) {
          <button type="button" class="ai-chip" [class]="c.state" (click)="openAi()">
            <span class="sq" aria-hidden="true"></span>{{ c.text }}
          </button>
        }
        <div class="me">
          <button type="button" class="avatar" aria-label="Account menu" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">
            @if (session.account()?.picture) { <img [src]="session.account()!.picture" alt="" referrerpolicy="no-referrer"> } @else { {{ session.initials() }} }
          </button>
          @if (menuOpen()) {
            <div class="menu-pop" role="menu">
              <div class="who">
                <span class="avatar big">{{ session.initials() }}</span>
                <span><b>{{ session.account()?.profile?.display_name || session.account()?.name }}</b><span class="muted email">{{ session.account()?.email }}</span></span>
              </div>
              <a role="menuitem" routerLink="/settings/profile" (click)="menuOpen.set(false)">Profile</a>
              <a role="menuitem" routerLink="/settings/llm" (click)="menuOpen.set(false)">Settings</a>
              <button type="button" role="menuitem" class="out" (click)="signOut()">Log out</button>
            </div>
          }
        </div>
      </div>
    </header>
    @if (error()) { <div class="wrap"><p class="alert" style="margin-top:16px">{{ error() }}</p></div> }
    @if (session.loaded()) { <router-outlet /> } @else if (!error()) { <app-loader /> }
    @if (wizard.request(); as req) { <app-plan-wizard [request]="req" /> }
  `,
  styles: `
    .ai-chip{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 14px;margin-left:auto;margin-right:10px;border:1px solid var(--ink);border-radius:18px;background:var(--surface);font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
    .ai-chip + .me{margin-left:0}
    .ai-chip .sq{width:10px;height:10px;border-radius:2px;background:var(--ok)}
    .ai-chip.running .sq{background:var(--red);animation:ai-beat 1.1s ease-in-out infinite}
    .ai-chip.waiting{border-color:var(--red)}
    .ai-chip.waiting .sq,.ai-chip.error .sq{background:var(--red)}
    .ai-chip.scheduled .sq{background:#d98a00}
    @keyframes ai-beat{0%,100%{transform:scale(1) rotate(0)}45%{transform:scale(1.2) rotate(45deg)}}
    @media(prefers-reduced-motion:reduce){.ai-chip .sq{animation:none!important}}
    @media(max-width:700px){.ai-chip{order:2;margin-left:0}}
    .nav{background:var(--panel);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:30}
    .bar-in{display:flex;flex-wrap:wrap;align-items:center;gap:12px 28px;padding-block:12px}
    .brand{display:flex;align-items:center;gap:10px;text-decoration:none;font:700 19px var(--display);letter-spacing:-.02em}
    nav{display:flex;flex-wrap:wrap;gap:4px}
    nav a{padding:9px 14px;border-radius:7px;text-decoration:none;font-weight:500;display:flex;align-items:center;gap:7px}
    nav a:hover{background:var(--panel2)}
    nav a.on{background:var(--ink);color:var(--on-ink)}
    .badge{background:var(--red);color:#fff;border-radius:9px;font-size:12px;padding:0 7px;line-height:18px}
    .me{margin-left:auto;position:relative}
    .avatar{width:36px;height:36px;border-radius:50%;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-size:13px;font-weight:600;border:0;cursor:pointer;overflow:hidden;padding:0}
    .avatar img{width:100%;height:100%}
    .avatar.big{width:40px;height:40px;flex:none;cursor:default}
    .menu-pop{position:absolute;right:0;top:46px;z-index:40;width:272px;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:8px;display:grid;gap:2px}
    .who{display:flex;align-items:center;gap:12px;padding:8px 10px 12px;border-bottom:1px solid var(--line2);margin-bottom:4px}
    .who b{display:block}.email{display:block;overflow:hidden;text-overflow:ellipsis}
    .menu-pop a,.menu-pop button{padding:10px;border-radius:7px;text-decoration:none;font-weight:500;text-align:left;border:0;background:none;cursor:pointer;font-size:15px}
    .menu-pop a:hover,.menu-pop button:hover{background:var(--panel2)}
    .menu-pop .out{color:var(--red-ink);font-weight:600;border-top:1px solid var(--line2);border-radius:0 0 7px 7px;margin-top:4px}
    .menu{display:none;margin-left:auto}
    @media(max-width:860px){
      .menu{display:inline-flex}
      nav{display:none;order:3;width:100%;flex-direction:column}
      nav.show{display:flex}
      .me{margin-left:0}
    }
  `,
})
export class Shell implements OnInit {
  readonly session = inject(Session);
  readonly wizard = inject(PlanWizardService);
  readonly ai = inject(AiRunService);
  private auth = inject(Auth);
  private el = inject(ElementRef<HTMLElement>);

  readonly menuOpen = signal(false);
  readonly navOpen = signal(false);
  readonly error = signal('');

  constructor() {
    inject(Router).events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => this.navOpen.set(false));
  }

  async ngOnInit() {
    try { await this.session.load(); } catch (e) { this.error.set(errorText(e)); }
    void this.ai.loadLatest();
  }

  /** A Create with AI run going on while the drawer is closed. */
  readonly aiChip = computed(() => {
    const r = this.ai.run();
    if (!r || !this.ai.background() || this.wizard.request()) return null;
    const text = { running: 'Drafting your plan…', waiting: 'AI plan: waiting for you', review: 'AI plan ready', scheduled: 'AI plan: waiting for a reset',
      error: 'AI plan stopped', stopped: '', done: '' }[r.status];
    return text ? { state: r.status, text } : null;
  });

  openAi() {
    this.ai.background.set(false);
    this.wizard.open({ mode: 'blank', tab: 'ai' });
  }

  @HostListener('document:click', ['$event'])
  closeMenu(e: MouseEvent) {
    if (this.menuOpen() && !this.el.nativeElement.querySelector('.me')?.contains(e.target as Node)) this.menuOpen.set(false);
  }

  signOut() {
    this.menuOpen.set(false);
    this.session.reset();
    this.auth.logout();
  }
}
