import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmt, hm, parse } from '../../core/dates';
import { Dashboard, DueItem } from '../../core/models';
import { Session } from '../../core/session';
import { SectionLoader } from '../../shared/loader';
import { DayLogCard } from './day-log';
import { Heatmap } from './heatmap';
import { Welcome } from './welcome';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

@Component({
  selector: 'app-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DecimalPipe, Heatmap, DayLogCard, Welcome, SectionLoader],
  template: `
    @if (!session.activePlan()) {
      <app-welcome />
    } @else {
      @if (error()) { <div class="wrap"><p class="alert top">{{ error() }}</p></div> }
      @if (data(); as d) {
        <section class="band">
          <div class="wrap hero">
            <div class="head">
              <div>
                <h1>{{ d.plan.name }}</h1>
                <p class="lead">{{ fmt(d.plan.start, true) }} to {{ fmt(d.plan.end, true) }} · {{ split(d) }} · <a routerLink="/plans">Change active plan</a></p>
              </div>
              <div class="stats">
                <div class="stat"><b>{{ planDay(d) }}</b><span>Plan day</span></div>
                <div class="stat"><b>{{ d.plan.days_left }}</b><span>Days left</span></div>
                <div class="stat"><b>{{ pct(d.plan.items_done, d.plan.items_total) | number: '1.0-0' }}%</b><span>Board done ({{ d.plan.items_done }}/{{ d.plan.items_total }})</span></div>
                <div class="stat"><b>{{ d.plan.hours_logged }}<small> / {{ d.plan.hours_target }} h</small></b><span>Hours logged</span></div>
              </div>
            </div>
            <div class="panels">
              <section class="card cal">
                <div class="between"><h2>Every day of the plan</h2><span class="muted">{{ d.streak }}-day streak</span></div>
                <app-heatmap [days]="d.heat" [today]="d.today" [selected]="logDay()" [weekStart]="weekStart()" (pick)="logDay.set($event)">
                  <div class="side">
                    <div><b>{{ hm(d.target_today) }}</b>Target today ({{ weekday(d.today) }})</div>
                    <div><b>{{ hm(d.logged_today) }}</b>Logged so far</div>
                    @if (d.next_custom; as c) {
                      <div><b class="red">{{ fmt(c.start) }}</b>{{ c.label || 'Custom days' }} {{ c.start <= d.today ? 'until ' + fmt(c.end) : 'starts' }}, {{ hm(c.minutes) }}/day</div>
                    }
                  </div>
                </app-heatmap>
              </section>
              <section class="card trk">
                <h2>Tracks</h2>
                @for (t of d.tracks; track t.id) {
                  <div class="t">
                    <div class="th"><b><i class="dot" [style.background]="t.color"></i>{{ t.name }}</b><span class="muted">{{ t.hours }} / {{ t.target_hours }} h</span></div>
                    <div class="bar"><i [style.width.%]="pct(t.hours, t.target_hours)" [style.background]="t.color"></i></div>
                    <p class="muted">{{ t.items_done }} of {{ t.items_total }} topics · {{ t.subs_done }} of {{ t.subs_total }} sub-items
                      @if (t.overdue) { · <span class="late">{{ t.overdue }} overdue</span> }</p>
                  </div>
                }
              </section>
            </div>
          </div>
        </section>
        <div class="wrap lower">
          <app-day-log class="col" [planId]="d.plan.id" [day]="logDay() ?? d.today" [start]="d.plan.start" [today]="d.today"
            [tracks]="d.tracks" (changed)="reload()" (dayChange)="logDay.set($event === d.today ? null : $event)" />
          <div class="col">
            <div class="between"><h2>Due soon on the board</h2><a class="open" routerLink="/board">Open board</a></div>
            @for (i of d.due_soon; track i.id) {
              <div class="due">
                <input type="checkbox" [checked]="false" [disabled]="ticking() === i.id" [attr.aria-label]="'Mark ' + i.title + ' done'" (change)="tick(i)">
                <span>{{ i.title }} <span class="tag" [style.background]="i.color">{{ i.track }}</span>
                  @if (i.subs_total) { <span class="sub muted">{{ i.subs_done }} of {{ i.subs_total }} done@if (i.next_sub) { · next: {{ i.next_sub }} }</span> }
                </span>
                <span class="muted when" [class.late]="i.due < d.today">{{ i.due < d.today ? 'Overdue · ' : '' }}{{ fmt(i.due) }}</span>
              </div>
            } @empty { <p class="empty">Nothing due. Nice.</p> }
            <div class="rev">
              @if (d.revision_topics) {
                <div><div class="big">{{ d.revision_topics }} {{ d.revision_topics === 1 ? 'topic' : 'topics' }}</div><div class="sm">on today's revision · about {{ hm(d.revision_minutes) }}</div></div>
                <a routerLink="/revision">Start revision</a>
              } @else {
                <div><div class="big">All revised</div><div class="sm">Nothing left on today's revision</div></div>
                <a routerLink="/revision">See what's coming up</a>
              }
            </div>
          </div>
        </div>
      } @else if (!error()) { <div class="wrap"><app-section-loader class="loading" label="Loading your dashboard…" /></div> }
    }
  `,
  styles: `
    .top{margin-top:16px}
    .loading{margin-top:32px}
    .hero{padding-block:28px 32px}
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:20px 32px}
    .head h1{font-size:40px;line-height:1.05}
    .head .lead a{color:var(--ink)}
    .stats{display:flex;flex-wrap:wrap;gap:14px 32px}
    .stat b small{font-size:18px}
    .panels{display:flex;flex-wrap:wrap;gap:24px;margin-top:24px}
    .cal{flex:999 1 640px}
    .trk{flex:1 1 340px}
    .side{display:grid;align-content:start;gap:12px;padding-left:12px;font-size:13px;color:var(--mute);min-width:150px}
    .side b{display:block;font:600 24px var(--display);color:var(--ink)}
    .side b.red{color:var(--red)}
    .trk h2{margin-bottom:6px}
    .t{padding:14px 0;border-top:1px solid var(--line2)}
    .th{display:flex;justify-content:space-between;gap:10px;margin-bottom:7px}
    .th b{font:600 16px var(--display);display:flex;align-items:center;gap:8px}
    .th .muted{white-space:nowrap}
    .t p{margin-top:7px}
    .late{color:var(--red-ink);font-weight:600}
    .lower{display:flex;flex-wrap:wrap;gap:32px;padding-block:32px 56px}
    .col{flex:1 1 460px}
    .open{font-size:13px;color:var(--ink)}
    .due{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:12px;align-items:center;padding:11px 0;border-bottom:1px solid var(--line2)}
    .due .tag{margin-left:4px;font-size:12px;padding:1px 8px}
    .due .sub{display:block}
    .when{white-space:nowrap}
    .rev{margin-top:20px;background:#0e1012;color:#fff;border-radius:10px;padding:20px 22px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px}
    .rev .big{font:600 30px/1 var(--display)}
    .rev .sm{font-size:13px;color:#c3cad0;margin-top:4px}
    .rev a{background:#fff;color:#0e1012;border-radius:7px;padding:12px 18px;text-decoration:none;font-weight:600}
  `,
})
export class DashboardPage {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly data = signal<Dashboard | null>(null);
  readonly error = signal('');
  readonly logDay = signal<string | null>(null);
  readonly ticking = signal<string | null>(null);
  readonly weekStart = computed(() => this.session.account()?.preferences.week_start ?? 'monday');
  readonly fmt = fmt;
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

  async tick(i: DueItem) {
    this.ticking.set(i.id);
    try { await this.api.setItemDone(i.id, true); this.reload(); }
    catch (e) { this.error.set(errorText(e)); }
    finally { this.ticking.set(null); }
  }

  pct(a: number, b: number) { return b ? Math.min(100, (a / b) * 100) : 0; }
  weekday(day: string) { return WEEKDAYS[parse(day).getDay()]; }

  planDay(d: Dashboard) {
    const p = d.plan;
    return p.plan_day < 1 ? `starts ${fmt(p.start)}` : `${p.plan_day} / ${p.total_days}`;
  }

  /** "55% DSA, 33% AI, 12% Revision" from the tracks' target hours. */
  split(d: Dashboard) {
    const total = d.tracks.reduce((a, t) => a + t.target_hours, 0);
    if (!total) return `${d.tracks.length} tracks`;
    return d.tracks.map(t => `${Math.round((t.target_hours / total) * 100)}% ${t.name}`).join(', ');
  }
}
