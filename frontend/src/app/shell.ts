import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { errorText } from './core/auth.interceptor';
import { PlanStore } from './core/plan-store';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <header class="nav">
      <div class="nav-in">
        <a class="brand" routerLink="/dashboard">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <rect x="2" y="2" width="6" height="6" rx="1.5" fill="currentColor"/>
            <rect x="9" y="2" width="6" height="6" rx="1.5" fill="currentColor" opacity=".55"/>
            <rect x="16" y="2" width="6" height="6" rx="1.5" fill="currentColor" opacity=".25"/>
            <rect x="2" y="9" width="6" height="6" rx="1.5" fill="currentColor" opacity=".55"/>
            <rect x="9" y="9" width="6" height="6" rx="1.5" fill="var(--red)"/>
            <rect x="2" y="16" width="6" height="6" rx="1.5" fill="currentColor" opacity=".25"/>
          </svg>
          Prep tracker
        </a>
        <button class="menu" (click)="open.set(!open())" [attr.aria-expanded]="open()" aria-label="Menu">☰</button>
        <nav [class.show]="open()" (click)="open.set(false)">
          <a routerLink="/dashboard" routerLinkActive="on">Dashboard</a>
          <a routerLink="/board" routerLinkActive="on">Plan board</a>
          <a routerLink="/revision" routerLinkActive="on">Revision
            @if (store.summary()?.cards_due) { <span class="badge">{{ store.summary()?.cards_due }}</span> }
          </a>
          <a routerLink="/plans" routerLinkActive="on">Plans</a>
        </nav>
        <div class="right">
          @if (store.plans().length) {
            <select aria-label="Current plan" [value]="store.plan()?.id" (change)="pick($any($event.target).value)">
              @for (p of store.plans(); track p.id) {
                <option [value]="p.id" [selected]="p.id === store.plan()?.id">{{ p.name }}</option>
              }
            </select>
          }
          <div class="user">
            @if (auth.user()?.picture) {
              <img [src]="auth.user()!.picture" alt="" referrerpolicy="no-referrer">
            } @else {
              <span class="avatar">{{ initials() }}</span>
            }
            <button class="ghost" (click)="signOut()">Sign out</button>
          </div>
        </div>
      </div>
    </header>
    @if (error()) { <div class="wrap"><p class="alert">{{ error() }}</p></div> }
    @if (store.loaded()) { <router-outlet /> } @else if (!error()) { <p class="wrap muted pad">Loading your plans…</p> }
  `,
  styles: `
    .nav{background:var(--panel);position:sticky;top:0;z-index:10;border-bottom:1px solid var(--line)}
    .nav-in{max-width:1240px;margin:0 auto;display:flex;align-items:center;gap:20px;padding:10px max(4vw,16px);flex-wrap:wrap}
    .brand{display:flex;align-items:center;gap:9px;font:700 19px var(--display);color:var(--ink);text-decoration:none;letter-spacing:-.02em}
    nav{display:flex;gap:4px}
    nav a{padding:8px 12px;border-radius:6px;color:var(--ink);text-decoration:none;font-weight:500;font-size:15px;display:flex;align-items:center;gap:6px}
    nav a:hover{background:var(--panel2)}
    nav a.on{background:var(--ink);color:var(--bg)}
    .badge{background:var(--red);color:#fff;border-radius:9px;font-size:12px;padding:0 7px;line-height:18px}
    .right{margin-left:auto;display:flex;align-items:center;gap:12px}
    .right select{max-width:240px}
    .user{display:flex;align-items:center;gap:8px}
    .user img,.avatar{width:32px;height:32px;border-radius:50%}
    .avatar{display:grid;place-items:center;background:var(--ink);color:var(--bg);font-size:13px;font-weight:600}
    .menu{display:none;margin-left:auto}
    .pad{padding-block:40px}
    @media(max-width:860px){
      .menu{display:block}
      nav{display:none;order:3;width:100%;flex-direction:column}
      nav.show{display:flex}
      .right{order:4;width:100%;margin-left:0}
      .right select{flex:1;max-width:none}
    }
  `,
})
export class Shell implements OnInit {
  auth = inject(AuthService);
  store = inject(PlanStore);
  private router = inject(Router);
  open = signal(false);
  error = signal('');

  async ngOnInit() {
    try {
      await this.store.load();
      await this.store.refreshSummary();
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  initials() {
    return (this.auth.user()?.name || this.auth.user()?.email || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  }

  pick(id: string) {
    this.store.select(id);
    this.store.refreshSummary();
    // Re-enter the current page so it reloads data for the new plan.
    const url = this.router.url;
    this.router.navigateByUrl('/', { skipLocationChange: true }).then(() => this.router.navigateByUrl(url));
  }

  signOut() {
    this.store.reset();
    this.auth.logout();
  }
}
