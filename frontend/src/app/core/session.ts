import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Api } from './api';
import { Account, PlanCard, Preferences } from './models';

/** Signed-in account, its plans and the active plan, shared by every page. */
@Injectable({ providedIn: 'root' })
export class Session {
  private api = inject(Api);
  private doc = inject(DOCUMENT);

  readonly account = signal<Account | null>(null);
  readonly plans = signal<PlanCard[]>([]);
  readonly loaded = signal(false);
  /** Topics still to revise today; shown as the nav badge. */
  readonly revisionBadge = signal(0);

  readonly activePlan = computed(() => this.plans().find(p => p.active) ?? null);
  readonly initials = computed(() => {
    const a = this.account();
    const name = a?.profile.display_name || a?.name || a?.email || '?';
    return name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  });

  constructor() {
    // Apply theme and density whenever preferences change.
    effect(() => this.applyPreferences(this.account()?.preferences));
  }

  async load() {
    const [account, plans] = await Promise.all([this.api.account(), this.api.plans()]);
    this.account.set(account);
    this.plans.set(plans);
    this.loaded.set(true);
    await this.refreshBadge();
  }

  async reloadPlans() {
    this.plans.set(await this.api.plans());
    await this.refreshBadge();
  }

  async refreshBadge() {
    const plan = this.activePlan();
    if (!plan) { this.revisionBadge.set(0); return; }
    const view = await this.api.revision(plan.id);
    this.revisionBadge.set(view.is_today ? view.topics.filter(t => !t.done).length : 0);
  }

  reset() {
    this.account.set(null);
    this.plans.set([]);
    this.loaded.set(false);
    this.revisionBadge.set(0);
  }

  private applyPreferences(p: Preferences | undefined) {
    const root = this.doc.documentElement;
    const theme = p?.theme ?? 'system';
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    root.classList.toggle('compact', p?.density === 'compact');
  }
}
