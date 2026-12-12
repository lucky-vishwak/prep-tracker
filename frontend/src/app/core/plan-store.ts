import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { Plan, Summary } from './models';

const PLAN_KEY = 'prep.plan';

/** Plans for the signed-in user plus the one currently selected in the nav bar. */
@Injectable({ providedIn: 'root' })
export class PlanStore {
  private api = inject(ApiService);

  readonly plans = signal<Plan[]>([]);
  readonly loaded = signal(false);
  readonly planId = signal<string | null>(this.saved());
  readonly plan = computed<Plan | null>(() => this.plans().find(p => p.id === this.planId()) ?? this.plans()[0] ?? null);
  readonly summary = signal<Summary | null>(null);

  trackName(id: string | null) {
    return this.plan()?.tracks.find(t => t.id === id)?.name ?? 'Other';
  }
  trackColor(id: string | null) {
    return this.plan()?.tracks.find(t => t.id === id)?.color ?? '#7a8590';
  }

  async load() {
    this.plans.set(await this.api.plans());
    this.loaded.set(true);
    const p = this.plan();
    if (p && p.id !== this.planId()) this.select(p.id);
  }

  select(id: string) {
    this.planId.set(id);
    this.summary.set(null);
    try { localStorage.setItem(PLAN_KEY, id); } catch { /* ignore */ }
  }

  upsert(plan: Plan) {
    const rest = this.plans().filter(p => p.id !== plan.id);
    this.plans.set([...rest, plan]);
  }

  remove(id: string) {
    this.plans.set(this.plans().filter(p => p.id !== id));
    if (this.planId() === id) {
      const next = this.plans()[0];
      if (next) this.select(next.id); else this.planId.set(null);
    }
  }

  async refreshSummary() {
    const p = this.plan();
    this.summary.set(p ? await this.api.summary(p.id) : null);
  }

  reset() {
    this.plans.set([]);
    this.loaded.set(false);
    this.summary.set(null);
  }

  private saved() {
    try { return localStorage.getItem(PLAN_KEY); } catch { return null; }
  }
}
