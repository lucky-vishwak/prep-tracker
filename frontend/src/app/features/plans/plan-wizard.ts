import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { ISO_DAYS, fmt, fmtDay, hm, ymd } from '../../core/dates';
import { Schedule } from '../../core/models';
import { PlanWizardService, WizardRequest } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { SideDrawer } from '../../shared/side-drawer';
import { passLabel } from '../../shared/pass-label';
import { ItemEditor } from './wizard/item-editor';
import { GapFix, gapFixes } from './wizard/time-gap';
import {
  WGroup, WPlan, availableMinutes, blankPlan, countItems, fromDraft, newCustom, newGroup, newItem, newTrack, planDays, stepError, toDraft,
} from './wizard/model';

const STEPS = ['Plan and time', 'Tracks', 'Board items', 'Revision'];

/** New / edit plan: four steps in a half-screen drawer. */
@Component({
  selector: 'app-plan-wizard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SideDrawer, ItemEditor],
  template: `
    <app-side-drawer size="half" [title]="title()" [subtitle]="subtitle()" (closed)="close()">
      <ol drawer-head class="steps">
        @for (s of steps; track $index) {
          <li [class.on]="step() === $index" [class.past]="step() > $index">
            <button type="button" [disabled]="!plan() || !canJump($index)" (click)="go($index)">
              <span class="n">{{ $index + 1 }}</span>{{ s }}
            </button>
          </li>
        }
      </ol>

      @if (plan(); as p) {
        @switch (step()) {
          @case (0) {
            <div class="stack">
              <label class="lab">Plan name<input class="in" [(ngModel)]="p.name" placeholder="e.g. GenAI interview prep" (ngModelChange)="touch()"></label>
              <div class="grid2">
                <label class="lab">Start<input class="in" type="date" [(ngModel)]="p.start" (ngModelChange)="touch()"></label>
                <label class="lab">End<input class="in" type="date" [(ngModel)]="p.end" (ngModelChange)="touch()"></label>
                <label class="lab">Weekday minutes<input class="in" type="number" min="0" max="1440" step="15" [(ngModel)]="p.weekday_minutes" (ngModelChange)="touch()"></label>
                <label class="lab">Weekend minutes<input class="in" type="number" min="0" max="1440" step="15" [(ngModel)]="p.weekend_minutes" (ngModelChange)="touch()"></label>
              </div>
              <div class="facts">
                <div class="stat"><b>{{ days() }}</b><span>Days</span></div>
                <div class="stat"><b>{{ availableHours() }}<small> h</small></b><span>Available</span></div>
                <div class="stat"><b>{{ p.custom_days.length }}</b><span>Custom days</span></div>
              </div>
              <div>
                <h3>Custom days</h3>
                <p class="muted">Days with more or less time than usual: leave, travel, exam week. They replace the weekday or weekend minutes.</p>
              </div>
              @for (c of p.custom_days; track c.key) {
                <div class="custom">
                  <label class="lab">Label<input class="in" [(ngModel)]="c.label" placeholder="Leave break" (ngModelChange)="touch()"></label>
                  <label class="lab">From<input class="in" type="date" [(ngModel)]="c.start" (ngModelChange)="touch()"></label>
                  <label class="lab">To<input class="in" type="date" [(ngModel)]="c.end" (ngModelChange)="touch()"></label>
                  <label class="lab">Min/day<input class="in" type="number" min="0" max="1440" step="15" [(ngModel)]="c.minutes" (ngModelChange)="touch()"></label>
                  <button type="button" class="btn ghost icon-btn" [attr.aria-label]="'Remove ' + (c.label || 'custom day')" (click)="removeAt(p.custom_days, c)">✕</button>
                </div>
              }
              <button type="button" class="btn dashed" (click)="p.custom_days.push(newCustom(p.start)); touch()">+ Add custom days</button>
            </div>
          }
          @case (1) {
            <div class="stack">
              <p class="muted">Tracks split your time. A track named "Revision" sets how many hours the revision schedule can use.</p>
              @for (t of p.tracks; track t.key) {
                <div class="track">
                  <input type="color" class="color" [(ngModel)]="t.color" [attr.aria-label]="(t.name || 'Track') + ' colour'" (ngModelChange)="touch()">
                  <input class="in" [(ngModel)]="t.name" placeholder="Track name" aria-label="Track name" (ngModelChange)="touch()">
                  <label class="hrs"><input class="in" type="number" min="0" max="10000" [(ngModel)]="t.target_hours" aria-label="Target hours" (ngModelChange)="touch()"><span class="muted">h</span></label>
                  <button type="button" class="btn ghost icon-btn" [attr.aria-label]="'Remove ' + (t.name || 'track')" (click)="removeTrack(t.key)">✕</button>
                </div>
              }
              <button type="button" class="btn dashed" (click)="p.tracks.push(newTrack(p.tracks.length)); touch()">+ Add track</button>
              <div class="fit card">
                <div class="between"><b>Planned vs available</b><span class="num">{{ targetHours() }} of {{ availableHours() }} h</span></div>
                <div class="bar">
                  @for (t of p.tracks; track t.key) { <i [style.width.%]="share(t.target_hours)" [style.background]="t.color" [title]="t.name"></i> }
                </div>
                @if (targetHours() > availableHours()) {
                  <div class="between gap-row">
                    <p class="muted warn">{{ targetHours() - availableHours() }} h more than the plan has. Lower some targets or add time in step 1.</p>
                    @if (fixes().length) {
                      <button type="button" class="btn out sm" [attr.aria-expanded]="gapOpen()" (click)="gapOpen.set(!gapOpen())">
                        {{ gapOpen() ? 'Hide suggestions' : 'Fix the time gap' }}
                      </button>
                    }
                  </div>
                  @if (gapOpen()) {
                    <ul class="fixes" aria-label="Ways to close the time gap">
                      @for (f of fixes(); track f.title) {
                        <li>
                          <div><b>{{ f.title }}</b><span class="muted">{{ f.detail }}</span></div>
                          <button type="button" class="btn sm" (click)="applyFix(f)">Apply</button>
                        </li>
                      }
                    </ul>
                  }
                } @else {
                  <p class="muted">{{ availableHours() - targetHours() }} h left unassigned.</p>
                }
                @if (fixedNote()) { <p class="muted ok" role="status">{{ fixedNote() }}</p> }
              </div>
            </div>
          }
          @case (2) {
            <div class="stack">
              <div class="between">
                <p class="muted">Groups hold topics; topics can have sub-items up to three levels. Untick anything you don't want. Topics with a due date join revision.</p>
                <span class="pill">{{ counts().items }} items · {{ counts().subs }} sub-items</span>
              </div>
              @for (g of p.groups; track g.key) {
                <section class="group" [class.off]="!g.on">
                  <div class="gh">
                    <input type="checkbox" [(ngModel)]="g.on" [attr.aria-label]="'Include ' + (g.name || 'group')" (ngModelChange)="touch()">
                    <button type="button" class="btn ghost icon-btn tog" [attr.aria-expanded]="g.open" [attr.aria-label]="(g.open ? 'Collapse ' : 'Expand ') + (g.name || 'group')" (click)="g.open = !g.open">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" [style.transform]="g.open ? 'rotate(90deg)' : ''" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
                    </button>
                    <input class="in name" [(ngModel)]="g.name" placeholder="Group name" aria-label="Group name" [disabled]="!g.on" (ngModelChange)="touch()">
                    <select class="in trk" [(ngModel)]="g.track" aria-label="Track" [disabled]="!g.on" (ngModelChange)="touch()">
                      <option [ngValue]="null">No track</option>
                      @for (t of p.tracks; track t.key) { <option [ngValue]="t.key">{{ t.name || 'Untitled track' }}</option> }
                    </select>
                    <span class="pill">{{ groupCount(g) }}</span>
                    <button type="button" class="btn ghost icon-btn" [attr.aria-label]="'Remove ' + (g.name || 'group')" (click)="removeAt(p.groups, g)">✕</button>
                  </div>
                  @if (g.open) {
                    <div class="gb">
                      <app-item-editor [items]="g.items" (changed)="touch()" />
                      <button type="button" class="btn ghost sm add" [disabled]="!g.on" (click)="g.items.push(newItem()); touch()">+ Add item</button>
                    </div>
                  }
                </section>
              } @empty { <p class="empty">No groups yet. Add one, then its topics.</p> }
              <button type="button" class="btn dashed" (click)="p.groups.push(newGroup(p.tracks[0]?.key ?? null)); touch()">+ Add group</button>
            </div>
          }
          @case (3) {
            <div class="stack">
              <div>
                <h3>Revision days</h3>
                <p class="muted">Pick the weekdays you revise. The schedule below is worked out for you and updates as you change days.</p>
              </div>
              <div class="row" role="group" aria-label="Revision weekdays">
                @for (d of isoDays; track $index) {
                  <button type="button" class="chip" [attr.aria-pressed]="p.revision_weekdays.includes($index)" (click)="toggleDay($index)">{{ d }}</button>
                }
              </div>
              @if (previewError()) { <p class="alert">{{ previewError() }}</p> }
              @if (preview(); as s) {
                <div class="facts">
                  <div class="stat"><b>{{ s.revision_days }}</b><span>Revision days</span></div>
                  <div class="stat"><b>{{ s.topics }}</b><span>Topics</span></div>
                  <div class="stat"><b>{{ s.per_topic }}×</b><span>Per topic</span></div>
                  <div class="stat"><b>{{ hm(s.total_minutes) }}</b><span>Total</span></div>
                </div>
                @if (s.warning) { <p class="alert">{{ s.warning }}</p> }
                @if (s.budget_note) { <p class="muted">{{ s.budget_note }}</p> }
                <details>
                  <summary>How the schedule is worked out</summary>
                  <ul class="muted how">
                    <li>A topic joins on the first revision day after its due date, then comes back about 2, 4, 7 and 16 days after each pass: five passes in all.</li>
                    <li>Each pass is shorter: full time, then 60%, 40%, 25% and 15%. Full time is 20 min plus 8 min per sub-item for DSA (5 min for other tracks), at most 90 min.</li>
                    <li>A day's budget is the Revision track's hours spread over the revision days, capped at half of that day's target. New topics take up to 75% of it; older ones shrink to fit (never under 5 min).</li>
                    <li>The last revision day is a final sweep of every topic, using the whole day.</li>
                  </ul>
                </details>
                <div class="days">
                  @for (d of shownDays(); track d.day) {
                    <div class="day" [class.final]="d.final">
                      <div class="between"><b>{{ fmtDay(d.day) }}{{ d.final ? ' · final sweep' : '' }}</b><span class="muted num">{{ d.minutes }} / {{ d.budget }} min</span></div>
                      <ul>@for (e of d.entries; track $index) { <li><span>{{ e.topic }}</span><span class="muted">{{ passLabel(e) }} · {{ e.minutes }}m</span></li> }</ul>
                    </div>
                  } @empty { <p class="empty">No revision days yet: pick at least one weekday and give some topics a due date.</p> }
                </div>
                @if (s.days.length > 5) {
                  <button type="button" class="btn ghost sm" (click)="showAll.set(!showAll())">{{ showAll() ? 'Show first 5' : 'Show all ' + s.days.length + ' days' }}</button>
                }
              } @else if (!previewError()) { <p class="empty">Working out the schedule…</p> }
            </div>
          }
        }
      } @else if (!loadError()) { <p class="empty">Loading…</p> }
      @if (loadError()) { <p class="alert">{{ loadError() }}</p> }

      <div drawer-footer class="foot">
        @if (error()) { <p class="alert">{{ error() }}</p> }
        <div class="between">
          <button type="button" class="btn" (click)="step() ? go(step() - 1) : close()">{{ step() ? 'Back' : 'Cancel' }}</button>
          @if (step() < 3) {
            <button type="button" class="btn pri" [disabled]="!plan()" (click)="go(step() + 1)">Next: {{ steps[step() + 1] }}</button>
          } @else {
            <button type="button" class="btn pri" [disabled]="busy()" (click)="save()">{{ editing() ? 'Save plan' : 'Create plan' }}</button>
          }
        </div>
      </div>
    </app-side-drawer>
  `,
  styles: `
    .steps{list-style:none;margin:0;padding:0 0 14px;display:flex;flex-wrap:wrap;gap:4px 18px}
    .steps button{display:flex;align-items:center;gap:8px;border:0;background:none;padding:4px 0;font-weight:500;color:var(--mute);cursor:pointer}
    .steps button:disabled{cursor:default}
    .steps .n{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:12px;border:1px solid var(--line)}
    .steps .on button{color:var(--ink);font-weight:600}
    .steps .on .n{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}
    .steps .past .n{background:var(--ok);color:#fff;border-color:var(--ok)}
    .facts{display:flex;flex-wrap:wrap;gap:16px 36px;padding:14px 0;border-block:1px solid var(--line2)}
    .facts .stat b{font-size:28px}
    .custom{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr) 90px auto;gap:8px;align-items:end}
    .track{display:grid;grid-template-columns:44px minmax(0,1fr) 110px auto;gap:8px;align-items:center}
    .color{width:44px;height:var(--row);padding:2px;border:1px solid var(--line);border-radius:7px;background:var(--surface);cursor:pointer}
    .hrs{display:flex;align-items:center;gap:6px}
    .fit{display:grid;gap:10px;background:var(--soft)}
    .fit .bar>i{border-radius:0}
    .warn{color:var(--red-ink);font-weight:600}
    .gap-row{align-items:center}
    .gap-row p{margin:0;flex:1 1 260px}
    .ok{color:var(--ok);font-weight:600;margin:0}
    .fixes{list-style:none;margin:0;padding:0;display:grid;gap:8px}
    .fixes li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
    .fixes li div{display:grid;gap:2px;min-width:0}
    .num{font-variant-numeric:tabular-nums;white-space:nowrap}
    .group{border:1px solid var(--line);border-radius:10px;padding:8px 10px}
    .group.off{background:var(--soft)}
    .gh{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    .gh .name{flex:1 1 180px;font-weight:600}
    .gh .trk{width:150px}
    .tog{width:30px;height:30px}
    .tog svg{transition:transform .15s}
    .gb{display:grid;gap:4px;padding:8px 0 4px 12px}
    .add{justify-self:start}
    details summary{cursor:pointer;font-weight:600;font-size:14px}
    .how{display:grid;gap:6px;padding-left:18px;margin:10px 0 0}
    .days{display:grid;gap:10px}
    .day{border:1px solid var(--line2);border-radius:8px;padding:10px 12px;display:grid;gap:6px}
    .day.final{border-color:var(--ink)}
    .day ul{list-style:none;margin:0;padding:0;display:grid;gap:3px;font-size:14px}
    .day li{display:flex;justify-content:space-between;gap:10px}
    .day li .muted{white-space:nowrap}
    .foot{display:grid;gap:10px}
    @media(max-width:700px){.custom{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.track{grid-template-columns:44px minmax(0,1fr) 90px auto}}
  `,
})
export class PlanWizard implements OnInit, OnDestroy {
  readonly request = input.required<WizardRequest>();
  private api = inject(Api);
  private session = inject(Session);
  private wizard = inject(PlanWizardService);
  private router = inject(Router);

  readonly steps = STEPS;
  readonly isoDays = ISO_DAYS;
  readonly plan = signal<WPlan | null>(null);
  readonly step = signal(0);
  /** Bumped on every edit, since the wizard edits plain objects in place. */
  private version = signal(0);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly loadError = signal('');
  readonly preview = signal<Schedule | null>(null);
  readonly previewError = signal('');
  readonly showAll = signal(false);
  private timer?: ReturnType<typeof setTimeout>;

  readonly editing = computed(() => this.request().mode === 'edit');
  readonly title = computed(() => (this.editing() ? 'Edit plan' : 'New plan'));
  readonly subtitle = computed(() => `Step ${this.step() + 1} of 4 · ${STEPS[this.step()]}`);
  readonly days = computed(() => { this.version(); const p = this.plan(); return p ? planDays(p) : 0; });
  readonly availableHours = computed(() => { this.version(); const p = this.plan(); return p ? Math.round(availableMinutes(p) / 60) : 0; });
  readonly targetHours = computed(() => { this.version(); return (this.plan()?.tracks ?? []).reduce((a, t) => a + (+t.target_hours || 0), 0); });
  readonly counts = computed(() => {
    this.version();
    return (this.plan()?.groups ?? []).filter(g => g.on).reduce((a, g) => {
      const c = countItems(g.items);
      return { items: a.items + c.items, subs: a.subs + c.subs };
    }, { items: 0, subs: 0 });
  });
  readonly gapOpen = signal(false);
  readonly fixedNote = signal('');
  readonly fixes = computed(() => { this.version(); const p = this.plan(); return p ? gapFixes(p) : []; });
  readonly shownDays = computed(() => { const d = this.preview()?.days ?? []; return this.showAll() ? d : d.slice(0, 5); });

  readonly newCustom = newCustom;
  readonly newTrack = newTrack;
  readonly newGroup = newGroup;
  readonly newItem = newItem;
  readonly fmt = fmt;
  readonly fmtDay = fmtDay;
  readonly hm = hm;
  readonly passLabel = passLabel;

  async ngOnInit() {
    const r = this.request();
    try {
      if (r.mode === 'edit' && r.planId) this.plan.set(fromDraft(await this.api.planDraft(r.planId)));
      else if (r.mode === 'template' && r.templateKey) this.plan.set(fromDraft(await this.api.template(r.templateKey, ymd())));
      else this.plan.set(blankPlan());
    } catch (e) { this.loadError.set(errorText(e)); }
  }

  ngOnDestroy() { clearTimeout(this.timer); }

  touch() {
    this.version.update(v => v + 1);
    this.error.set('');
    this.fixedNote.set('');
    if (this.step() === 3) this.schedulePreview();
  }

  canJump(i: number) {
    const p = this.plan();
    if (!p) return false;
    for (let s = 0; s < i; s++) if (stepError(p, s)) return false;
    return true;
  }

  go(i: number) {
    const p = this.plan();
    if (!p) return;
    if (i > this.step()) {
      for (let s = this.step(); s < i; s++) {
        const err = stepError(p, s);
        if (err) { this.error.set(err); this.step.set(s); return; }
      }
    }
    this.error.set('');
    this.step.set(i);
    if (i === 3) this.schedulePreview(0);
  }

  share(h: number) {
    const total = Math.max(this.targetHours(), this.availableHours());
    return total ? ((+h || 0) / total) * 100 : 0;
  }

  applyFix(f: GapFix) {
    const p = this.plan();
    if (!p) return;
    f.apply(p);
    this.gapOpen.set(false);
    this.touch();
    this.fixedNote.set(`Applied: ${f.detail}.`);
  }

  groupCount(g: WGroup) { this.version(); const c = countItems(g.items); return `${c.items} · ${c.subs}`; }

  removeAt<T>(list: T[], x: T) { list.splice(list.indexOf(x), 1); this.touch(); }

  removeTrack(key: number) {
    const p = this.plan()!;
    p.tracks = p.tracks.filter(t => t.key !== key);
    for (const g of p.groups) if (g.track === key) g.track = null;
    this.touch();
  }

  toggleDay(d: number) {
    const p = this.plan()!;
    p.revision_weekdays = p.revision_weekdays.includes(d) ? p.revision_weekdays.filter(x => x !== d) : [...p.revision_weekdays, d].sort();
    this.touch();
  }

  private schedulePreview(delay = 300) {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const p = this.plan();
      if (!p) return;
      try {
        this.preview.set(await this.api.previewRevision(toDraft(p)));
        this.previewError.set('');
      } catch (e) { this.previewError.set(errorText(e)); }
    }, delay);
  }

  async save() {
    const p = this.plan();
    if (!p) return;
    for (let s = 0; s < 3; s++) {
      const err = stepError(p, s);
      if (err) { this.error.set(err); this.step.set(s); return; }
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const r = this.request();
      if (r.mode === 'edit' && r.planId) await this.api.updatePlan(r.planId, toDraft(p));
      else await this.api.createPlan(toDraft(p));
      await this.session.reloadPlans();
      this.close();
      if (r.mode !== 'edit') this.router.navigate(['/dashboard']);
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  close() { this.wizard.close(); }
}
