import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { ISO_DAYS, fmtDay, hm, host } from '../../core/dates';
import { RevisionView, SessionTopic } from '../../core/models';
import { Session } from '../../core/session';
import { passLabel } from '../../shared/pass-label';

@Component({
  selector: 'app-revision',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (!session.activePlan()) {
      <div class="wrap page"><h1>Revision</h1><p class="empty">No active plan. <a class="link" routerLink="/plans">Create or pick one in Plans.</a></p></div>
    } @else {
      <section class="band">
        <div class="wrap head">
          <div>
            <h1>Revision</h1>
            <p class="lead">Topics come back on your revision days ({{ weekdays() }}) after their due date, then again at growing gaps. Do them any time that day.</p>
          </div>
          @if (view(); as v) {
            @if (v.session_day) {
              <div class="stats">
                <div class="stat"><b>{{ left() }}<small> / {{ v.topics.length }}</small></b><span>Topics left</span></div>
                <div class="stat"><b>{{ hm(minutesLeft()) }}</b><span>Time left</span></div>
              </div>
            }
          }
        </div>
      </section>
      <div class="wrap page main">
        <div class="stack">
          @if (error()) { <p class="alert">{{ error() }}</p> }
          @if (view(); as v) {
            @if (v.session_day) {
              <div class="between rule">
                <h2>{{ v.is_today ? "Today's set" : 'Early: set for ' + fmtDay(v.session_day) }}</h2>
                @if (!v.is_today) { <button type="button" class="btn ghost sm" (click)="load(false)">Back to today</button> }
              </div>
              @if (v.is_today && !left()) { <p class="done-all">All done for today. The next set is below.</p> }
              @for (t of v.topics; track t.entry_id) {
                <article class="card topic" [class.done]="t.done">
                  <div class="between">
                    <span class="row"><span class="tag" [style.background]="t.color">{{ t.track }}</span><span class="pill">{{ passLabel(t) }}</span></span>
                    <span class="muted num">{{ t.minutes }} min</span>
                  </div>
                  <h3>{{ t.title }}</h3>
                  @if (t.src) { <a class="link src" [href]="t.src" target="_blank" rel="noopener">{{ host(t.src) }}</a> }
                  <ul>
                    @for (k of t.tasks; track $index) {
                      <li>@if (k.src) { <a class="link" [href]="k.src" target="_blank" rel="noopener">{{ k.title }}</a> } @else { {{ k.title }} }</li>
                    }
                  </ul>
                  <div class="between">
                    <span class="muted">{{ t.next_day ? 'Comes back ' + fmtDay(t.next_day) : 'Last time in this plan' }}</span>
                    <button type="button" class="btn" [class.pri]="!t.done" (click)="mark(t)">{{ t.done ? 'Revised ✓ Undo' : 'Mark revised' }}</button>
                  </div>
                </article>
              }
            } @else {
              <div class="card none">
                <h2>Nothing to revise today</h2>
                @if (v.upcoming.length) {
                  <p class="muted">Next set: {{ fmtDay(v.upcoming[0].day) }}, {{ v.upcoming[0].entries.length }} topics, about {{ hm(v.upcoming[0].minutes) }}.</p>
                  <button type="button" class="btn pri" (click)="load(true)">Start this set early</button>
                } @else if (!v.revision_days) {
                  <p class="muted">This plan has no revision schedule yet. Topics join once they have a due date and the plan has revision days.</p>
                  <a class="btn" routerLink="/plans">Set revision days in Plans</a>
                } @else { <p class="muted">You have finished every revision in this plan.</p> }
              </div>
            }
          } @else if (!error()) { <p class="empty">Loading…</p> }
        </div>
        <aside class="card side">
          <h2>Coming up</h2>
          @for (d of view()?.upcoming ?? []; track d.day; let first = $first) {
            <div class="up">
              <div class="between"><b>{{ fmtDay(d.day) }}</b><span class="muted num">{{ hm(d.minutes) }} of {{ hm(d.budget) }}</span></div>
              <ul>@for (e of d.entries; track $index) { <li><span>{{ e.topic }}</span><span class="muted">{{ passLabel(e) }} · {{ e.minutes }}m</span></li> }</ul>
              @if (first && view()?.is_today && !left()) { <button type="button" class="btn sm" (click)="load(true)">Start this set early</button> }
            </div>
          } @empty { <p class="muted">No more revision days scheduled.</p> }
          <p class="muted foot">Schedule is worked out from the plan: about 2, 4, 7 and 16 days between passes, shorter each time. Change revision days in <a class="link" routerLink="/plans">Plans</a>.</p>
        </aside>
      </div>
    }
  `,
  styles: `
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px 32px;padding-block:28px}
    .stats{display:flex;gap:32px}
    .main{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:24px;align-items:start}
    .topic{display:grid;gap:10px}
    .topic.done{opacity:.6}
    .topic ul{margin:0;padding-left:20px;display:grid;gap:4px}
    .src{font-size:13px;justify-self:start}
    .num{font-variant-numeric:tabular-nums;white-space:nowrap}
    .done-all{background:var(--ok-bg);color:var(--ok);padding:10px 14px;border-radius:8px;font-weight:600}
    .none{display:grid;gap:10px;justify-items:start}
    .side{display:grid;gap:16px;position:sticky;top:84px}
    .up{display:grid;gap:8px;padding-top:12px;border-top:1px solid var(--line2)}
    .up ul{list-style:none;margin:0;padding:0;display:grid;gap:4px;font-size:14px}
    .up li{display:flex;justify-content:space-between;gap:10px}
    .up li .muted{white-space:nowrap}
    .up .btn{justify-self:start}
    .foot{border-top:1px solid var(--line2);padding-top:12px}
    @media(max-width:900px){.main{grid-template-columns:minmax(0,1fr)}.side{position:static}}
  `,
})
export class RevisionPage {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly view = signal<RevisionView | null>(null);
  readonly error = signal('');
  readonly left = computed(() => this.view()?.topics.filter(t => !t.done).length ?? 0);
  readonly minutesLeft = computed(() => this.view()?.topics.filter(t => !t.done).reduce((a, t) => a + t.minutes, 0) ?? 0);
  readonly weekdays = computed(() => (this.view()?.weekdays ?? []).map(d => ISO_DAYS[d]).join(', ') || 'none set');
  readonly fmtDay = fmtDay;
  readonly hm = hm;
  readonly host = host;
  readonly passLabel = passLabel;

  constructor() {
    effect(() => { if (this.session.activePlan()) this.load(false); });
  }

  async load(early: boolean) {
    const p = this.session.activePlan();
    if (!p) return;
    try {
      this.view.set(await this.api.revision(p.id, early));
      this.error.set('');
    } catch (e) { this.error.set(errorText(e)); }
  }

  async mark(t: SessionTopic) {
    const v = this.view();
    if (!v) return;
    const flip = (done: boolean) => this.view.set({ ...v, topics: v.topics.map(x => (x.entry_id === t.entry_id ? { ...x, done } : x)) });
    flip(!t.done);
    try {
      await this.api.setRevised(t.entry_id, !t.done);
      this.session.refreshBadge();
    } catch (e) {
      flip(t.done);
      this.error.set(errorText(e));
    }
  }
}
