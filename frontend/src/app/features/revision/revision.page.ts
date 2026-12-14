import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmtDay, hm, host } from '../../core/dates';
import { RevisionView, SessionTopic } from '../../core/models';
import { Session } from '../../core/session';
import { SectionLoader, SkeletonRows } from '../../shared/loader';
import { passLabel, passShort } from '../../shared/pass-label';
import { PlanWizardService } from '../../core/plan-wizard.service';

const ISO_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

@Component({
  selector: 'app-revision',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SectionLoader, SkeletonRows],
  template: `
    @if (!session.activePlan()) {
      <main class="wrap page"><h1>Revision</h1><p class="empty">No active plan. <a class="link" routerLink="/plans">Create or pick one in Plans.</a></p></main>
    } @else {
      <main class="wrap page">
        <div class="head">
          <div class="intro">
            <h1>Revision</h1>
            <p class="lead">Your plan books revision on <b>{{ weekdays() }}</b> and picks the topics for each day. Start whenever suits you that day, or start the next set early.</p>
          </div>
          @if (view(); as v) {
            <div class="stats">
              <div class="stat"><b>{{ doneCount() }}/{{ v.topics.length }}</b><span>{{ v.is_today ? "Today's topics done" : 'Topics done' }}</span></div>
              <div class="stat"><b>{{ minutesLeft() }}</b><span>Minutes left{{ v.is_today ? ' today' : '' }}</span></div>
              <div class="stat"><b>{{ v.revision_days }}</b><span>Revision days in plan</span></div>
            </div>
          }
        </div>
        @if (error()) { <p class="alert">{{ error() }}</p> }
        <div class="cols">
          <section class="today">
            @if (view(); as v) {
              @if (v.session_day) {
                <div class="between">
                  <h2>{{ v.is_today ? 'Today' : 'Early' }} · {{ fmtDay(v.session_day) }}</h2>
                  <span class="muted">About {{ totalMinutes() }} min · set by your plan
                    @if (!v.is_today) { · <button type="button" class="linkbtn" (click)="load(false)">Back to today</button> }</span>
                </div>
                <div class="prog"><div [style.width.%]="v.topics.length ? doneCount() / v.topics.length * 100 : 0"></div></div>
                @if (v.is_today && !left()) { <p class="done-all">All done for today. The next set is on the right.</p> }
                @for (t of v.topics; track t.entry_id) {
                  <article class="topic" [class.done]="t.done">
                    <div class="between">
                      <span class="row tags"><span class="tag" [style.background]="t.color">{{ t.track }}</span><span class="tag pass" [class.first]="t.kind === 'new'">{{ passLabel(t) }}</span></span>
                      <span class="muted mins">{{ t.minutes }} min</span>
                    </div>
                    <div>
                      <h3>{{ t.title }}</h3>
                      @if (t.src) { <a class="src" [href]="t.src" target="_blank" rel="noopener">Open source · {{ host(t.src) }}</a> }
                    </div>
                    @if (t.tasks.length) {
                      <div class="tasks">
                        <div class="tt">{{ t.kind === 'new' ? 'Go over these again' : 'Quick check' }}</div>
                        @for (k of t.tasks; track $index) {
                          <div class="task"><span>{{ k.title }}</span>@if (k.src) { <a [href]="k.src" target="_blank" rel="noopener">{{ host(k.src) }}</a> }</div>
                        }
                      </div>
                    }
                    <div class="row act">
                      <button type="button" class="btn pri" [class.ok]="t.done" [attr.aria-pressed]="t.done" (click)="mark(t)">{{ t.done ? 'Revised ✓' : 'Mark revised' }}</button>
                      <span class="muted">{{ t.next_day ? 'Back on ' + fmtDay(t.next_day) : 'Last time in this plan' }}</span>
                    </div>
                  </article>
                }
              } @else {
                <div class="none">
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
            } @else if (!error()) {
              <app-section-loader label="Loading today's revision…" />
            }
          </section>
          <aside class="side">
            <h2>Coming up</h2>
            @if (!view() && !error()) { <app-skeleton-rows label="Loading upcoming revision days" /> }
            @for (d of view()?.upcoming ?? []; track d.day; let first = $first) {
              <div class="up">
                <div class="between"><b>{{ fmtDay(d.day) }}</b><span class="muted mins">about {{ d.minutes }} of {{ d.budget }} min</span></div>
                <div class="chips">
                  @for (e of d.entries.slice(0, 3); track $index) { <span class="c" [class.new]="e.kind === 'new'">{{ e.topic }} · {{ passShort(e) }}</span> }
                  @if (d.entries.length > 3) { <span class="c">+{{ d.entries.length - 3 }} more</span> }
                </div>
                @if (first && view()?.is_today && !left()) { <button type="button" class="btn out sm" (click)="load(true)">Start this set early</button> }
              </div>
            } @empty { @if (view()) { <p class="muted">No more revision days scheduled.</p> } }
            <p class="foot">Topics come back about 2, 4, 7 and 16 days after each revision, with less time each pass. The schedule is worked out when you create the plan. To change your revision days, <button type="button" class="linkbtn" (click)="edit()">edit the plan</button>.</p>
          </aside>
        </div>
      </main>
    }
  `,
  styles: `
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:20px 40px}
    .intro{max-width:660px}
    .intro h1{font-size:40px;line-height:1.05}
    .intro b{color:var(--ink)}
    .stats{display:flex;gap:36px}
    .cols{display:flex;flex-wrap:wrap;gap:32px;margin-top:28px;align-items:flex-start}
    .today{flex:3 1 560px;display:flex;flex-direction:column;gap:14px}
    .side{flex:2 1 340px;display:flex;flex-direction:column;gap:14px}
    .prog{height:8px;border-radius:4px;background:var(--cell);overflow:hidden}
    .prog div{height:100%;background:var(--ok);transition:width .3s}
    .mins{white-space:nowrap}
    .topic{border:1px solid var(--line);border-left:5px solid var(--ink);border-radius:10px;padding:18px 20px;display:flex;flex-direction:column;gap:12px;background:var(--surface)}
    .topic.done{border-left-color:var(--ok);background:var(--ok-bg)}
    .topic.done h3{text-decoration:line-through}
    .topic h3{font-size:21px}
    .tags{gap:8px}
    .tag.pass{background:var(--cell);color:var(--ink)}
    .tag.pass.first{background:var(--ink);color:var(--on-ink)}
    .src{font-size:13px;color:var(--link)}
    .tasks{background:var(--panel2);border-radius:8px;padding:12px 14px}
    .tt{font-size:13px;font-weight:600;margin-bottom:6px}
    .task{display:flex;justify-content:space-between;gap:10px;font-size:14px;padding:3px 0}
    .task a{font-size:12px;color:var(--link);white-space:nowrap}
    .act{gap:10px}
    .act .btn{padding:0 20px}
    .btn.pri.ok{background:var(--ok);border-color:var(--ok);color:#fff}
    .done-all{background:var(--ok-bg);color:var(--ok);padding:10px 14px;border-radius:8px;font-weight:600}
    .none{border:1px solid var(--line);border-radius:10px;padding:22px;display:grid;gap:10px;justify-items:start}
    .up{border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:grid;gap:8px}
    .up b{font-family:var(--display)}
    .chips{display:flex;flex-wrap:wrap;gap:6px}
    .c{font-size:12px;border-radius:12px;padding:3px 10px;background:var(--cell)}
    .c.new{background:var(--ink);color:var(--on-ink)}
    .up .btn{justify-self:start}
    .foot{border-top:1px solid var(--line2);padding-top:14px;font-size:14px;color:var(--mute)}
    .linkbtn{border:0;background:none;padding:0;font:inherit;color:var(--ink);text-decoration:underline;cursor:pointer}
  `,
})
export class RevisionPage {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly view = signal<RevisionView | null>(null);
  readonly error = signal('');
  readonly left = computed(() => this.view()?.topics.filter(t => !t.done).length ?? 0);
  readonly minutesLeft = computed(() => this.view()?.topics.filter(t => !t.done).reduce((a, t) => a + t.minutes, 0) ?? 0);
  readonly doneCount = computed(() => this.view()?.topics.filter(t => t.done).length ?? 0);
  readonly totalMinutes = computed(() => this.view()?.topics.reduce((a, t) => a + t.minutes, 0) ?? 0);
  /** "Wednesdays and Sundays". */
  readonly weekdays = computed(() => {
    const names = (this.view()?.weekdays ?? []).map(d => ISO_NAMES[d] + 's');
    return names.length ? names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : 'no days yet';
  });
  readonly fmtDay = fmtDay;
  readonly hm = hm;
  readonly host = host;
  readonly passLabel = passLabel;
  readonly passShort = passShort;
  private wizard = inject(PlanWizardService);

  edit() { this.wizard.open({ mode: 'edit', planId: this.session.activePlan()!.id }); }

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
