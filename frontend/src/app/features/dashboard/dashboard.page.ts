import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmt, fmtDay, hm } from '../../core/dates';
import { Dashboard } from '../../core/models';
import { Session } from '../../core/session';
import { DayLogCard } from './day-log';
import { Heatmap } from './heatmap';
import { Welcome } from './welcome';

@Component({
  selector: 'app-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Heatmap, DayLogCard, Welcome],
  template: `
    @if (!session.activePlan()) {
      <app-welcome />
    } @else {
      @if (error()) { <div class="wrap"><p class="alert top">{{ error() }}</p></div> }
      @if (data(); as d) {
        <section class="band">
          <div class="wrap head">
            <div>
              <p class="muted">Active plan · <a class="link" routerLink="/plans">Change active plan</a></p>
              <h1>{{ d.plan.name }}</h1>
              <p class="lead">{{ fmt(d.plan.start) }} – {{ fmt(d.plan.end, true) }} · {{ dayLine(d) }}</p>
            </div>
            <div class="stats">
              <div class="stat"><b>{{ d.logged_today }}<small> / {{ d.target_today }}</small></b><span>Minutes today</span></div>
              <div class="stat"><b>{{ d.streak }}</b><span>Day streak</span></div>
              <div class="stat"><b>{{ d.plan.hours_logged }}<small> / {{ d.plan.hours_target }} h</small></b><span>Hours logged</span></div>
              <div class="stat"><b>{{ d.plan.items_done }}<small> / {{ d.plan.items_total }}</small></b><span>Topics done</span></div>
            </div>
          </div>
        </section>
        <div class="wrap page main">
          <div class="left">
            <section class="card">
              <div class="between"><h2>Every day of the plan</h2><span class="muted">Click a day to log it</span></div>
              <app-heatmap [days]="d.heat" [today]="d.today" [selected]="logDay()" [weekStart]="weekStart()" (pick)="logDay.set($event)" />
              @if (d.next_custom; as c) {
                <p class="custom muted"><i class="dot" style="background:var(--red)"></i>
                  {{ c.label }}: {{ fmt(c.start) }} – {{ fmt(c.end) }} at {{ hm(c.minutes) }} a day</p>
              }
            </section>
            <section class="card">
              <h2>Tracks</h2>
              <div class="tracks">
                @for (t of d.tracks; track t.id) {
                  <div class="t">
                    <div class="between">
                      <span class="row"><i class="dot" [style.background]="t.color"></i><b>{{ t.name }}</b></span>
                      <span class="num">{{ t.hours }} / {{ t.target_hours }} h</span>
                    </div>
                    <div class="bar"><i [style.width.%]="pct(t.hours, t.target_hours)" [style.background]="t.color"></i></div>
                    <p class="muted">{{ t.items_done }} of {{ t.items_total }} topics · {{ t.subs_done }} of {{ t.subs_total }} sub-items
                      @if (t.overdue) { · <span class="late">{{ t.overdue }} overdue</span> }</p>
                  </div>
                }
              </div>
            </section>
          </div>
          <div class="right">
            <section class="card">
              <app-day-log [planId]="d.plan.id" [day]="logDay() ?? d.today" [isToday]="(logDay() ?? d.today) === d.today"
                [tracks]="d.tracks" (changed)="reload()" (backToToday)="logDay.set(null)" />
            </section>
            <section class="card rev">
              <h2>Revision today</h2>
              @if (d.revision_topics) {
                <p><b>{{ d.revision_topics }} {{ d.revision_topics === 1 ? 'topic' : 'topics' }}</b> · about {{ hm(d.revision_minutes) }}</p>
                <a class="btn pri" routerLink="/revision">Start revision</a>
              } @else {
                <p class="muted">Nothing left to revise today.</p>
                <a class="btn" routerLink="/revision">See what's coming up</a>
              }
            </section>
            <section class="card">
              <div class="between"><h2>Due soon</h2><a class="link muted" routerLink="/board">Open board</a></div>
              @for (i of d.due_soon; track i.id) {
                <div class="due">
                  <div class="dh">
                    <span class="dt"><i class="dot" [style.background]="i.color"></i><b>{{ i.title }}</b></span>
                    <span class="pill" [class.late]="i.due < d.today">{{ i.due < d.today ? 'Overdue · ' : '' }}{{ fmtDay(i.due) }}</span>
                  </div>
                  @if (i.subs_total) {
                    <div class="bar thin"><i [style.width.%]="pct(i.subs_done, i.subs_total)" [style.background]="i.color"></i></div>
                    <p class="muted">{{ i.subs_done }} of {{ i.subs_total }} done@if (i.next_sub) { · next: {{ i.next_sub }} }</p>
                  }
                </div>
              } @empty { <p class="empty">Nothing due. Nice.</p> }
            </section>
          </div>
        </div>
      } @else if (!error()) { <p class="wrap empty">Loading…</p> }
    }
  `,
  styles: `
    .top{margin-top:16px}
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:24px;padding-block:28px}
    .head h1{margin-top:6px}
    .stats{display:grid;grid-template-columns:repeat(4,auto);gap:12px 32px}
    .main{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:20px;align-items:start}
    .left,.right{display:grid;gap:20px}
    .card{display:grid;gap:14px}
    .custom{display:flex;align-items:center;gap:8px}
    .tracks{display:grid;gap:16px}
    .t{display:grid;gap:6px}
    .num{font-variant-numeric:tabular-nums;white-space:nowrap}
    .late{color:var(--red-ink);font-weight:600}
    .pill.late{background:var(--red-bg)}
    .rev .btn{justify-self:start}
    .dh{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:start}
    .dt{display:flex;gap:8px;align-items:baseline}
    .due{display:grid;gap:6px;padding-top:12px;border-top:1px solid var(--line2)}
    @media(max-width:980px){.main{grid-template-columns:minmax(0,1fr)}.stats{grid-template-columns:repeat(2,auto)}}
  `,
})
export class DashboardPage {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly data = signal<Dashboard | null>(null);
  readonly error = signal('');
  readonly logDay = signal<string | null>(null);
  readonly weekStart = computed(() => this.session.account()?.preferences.week_start ?? 'monday');
  readonly fmt = fmt;
  readonly fmtDay = fmtDay;
  readonly hm = hm;

  constructor() {
    effect(() => {
      const plan = this.session.activePlan();
      if (plan) this.load(plan.id);
    });
  }

  private async load(id: string) {
    try {
      this.data.set(await this.api.dashboard(id));
      this.error.set('');
    } catch (e) { this.error.set(errorText(e)); }
  }

  reload() {
    const p = this.session.activePlan();
    if (p) this.load(p.id);
  }

  pct(a: number, b: number) { return b ? Math.min(100, (a / b) * 100) : 0; }

  dayLine(d: Dashboard) {
    const p = d.plan;
    if (p.plan_day < 1) return `starts ${fmt(p.start)}`;
    return `day ${p.plan_day} of ${p.total_days} · ${p.days_left} days left`;
  }
}
