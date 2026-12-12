import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { errorText } from '../core/auth.interceptor';
import { fmt, hm, parse, ymd } from '../core/dates';
import { HeatDay, Item, Starter } from '../core/models';
import { PlanStore } from '../core/plan-store';

@Component({
  selector: 'app-dashboard',
  imports: [FormsModule, RouterLink],
  template: `
  @if (!store.plan()) {
    <section class="wrap page onboard">
      <h1>Start your first plan</h1>
      <p class="muted lead">Pick a ready-made plan or build your own. You can edit everything later.</p>
      <div class="starters">
        @for (s of starters(); track s.key) {
          <div class="card">
            <h3>{{ s.name }}</h3>
            <p class="muted">Tracks, daily targets and board items included. Dates shift to start today.</p>
            <button class="pri" (click)="useStarter(s.key)" [disabled]="busy()">Use this plan</button>
          </div>
        }
        <div class="card">
          <h3>Blank plan</h3>
          <p class="muted">Set your own tracks, dates and targets.</p>
          <a routerLink="/plans" [queryParams]="{ new: 1 }"><button>Create blank plan</button></a>
        </div>
      </div>
      @if (error()) { <p class="alert">{{ error() }}</p> }
    </section>
  } @else {
    <section class="top">
      <div class="wrap">
        <div class="head">
          <div>
            <h1>{{ store.plan()!.name }}</h1>
            <p class="muted">{{ fmt(store.plan()!.start) }} to {{ fmt(store.plan()!.target) }}</p>
          </div>
          @if (s(); as s) {
            <div class="reads">
              <div><b>{{ s.plan_day > 0 ? s.plan_day + ' / ' + s.total_days : 'Not started' }}</b><span>Plan day</span></div>
              <div><b>{{ s.days_left }}</b><span>Days left</span></div>
              <div><b>{{ s.items_total ? round(s.items_done / s.items_total * 100) + '%' : '–' }}</b><span>Board done ({{ s.items_done }}/{{ s.items_total }})</span></div>
              <div><b>{{ s.hours_logged }}<small>{{ s.hours_target ? ' / ' + s.hours_target : '' }} h</small></b><span>Hours logged</span></div>
            </div>
          }
        </div>
        <div class="main">
          <div class="card">
            <div class="ctop"><h2>Every day of the plan</h2><span class="muted">{{ s()?.streak ? s()!.streak + '-day streak' : 'No streak yet' }}</span></div>
            <div class="heatwrap">
              <div class="dows"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span></div>
              <div class="heat">
                @for (c of cells(); track $index) {
                  @if (c) {
                    <button class="c" [class]="level(c)" [class.brk]="c.special" [class.today]="c.day === today"
                            [class.fut]="c.day > today" [title]="fmt(c.day) + ': ' + hm(c.minutes) + ' of ' + hm(c.target)"
                            [attr.aria-label]="fmt(c.day) + ' ' + hm(c.minutes)" (click)="pickDay(c.day)"></button>
                  } @else { <span class="c off"></span> }
                }
              </div>
            </div>
            <div class="legend">
              <span><i></i>Nothing</span><span><i class="l1"></i>Under half</span><span><i class="l2"></i>Half or more</span>
              <span><i class="l3"></i>Target hit</span><span><i class="brk"></i>Special period</span>
            </div>
          </div>
          <div class="card">
            <h2>Tracks</h2>
            @for (t of s()?.tracks ?? []; track t.track_id) {
              <div class="gauge">
                <div class="gt"><b><span class="dot" [style.background]="t.color"></span>{{ t.name }}</b><span>{{ t.hours }}{{ t.target_hours ? ' / ' + t.target_hours : '' }} h</span></div>
                <div class="bar"><i [style.width.%]="t.target_hours ? min(t.hours / t.target_hours * 100, 100) : 0" [style.background]="t.color"></i></div>
                <div class="gt sm"><span>{{ t.items_done }}/{{ t.items_total }} board items
                  @if (t.overdue) { · <em>{{ t.overdue }} overdue</em> }</span></div>
                <div class="bar thin"><i [style.width.%]="t.items_total ? t.items_done / t.items_total * 100 : 0" style="background:var(--ink)"></i></div>
              </div>
            }
          </div>
        </div>
      </div>
    </section>

    <section class="wrap page grid2">
      <div id="log">
        <h2>Log a day</h2>
        <div class="row mt"><input type="date" [(ngModel)]="day" (ngModelChange)="loadLog()" aria-label="Day">
          <span class="muted">Target {{ hm(targetFor(day)) }}</span></div>
        @for (t of store.plan()!.tracks; track t.id) {
          <div class="trk">
            <span><span class="dot" [style.background]="t.color"></span>{{ t.name }}</span>
            <span class="step">
              <button (click)="bump(t.id, -15)" aria-label="Less">−</button>
              <input type="number" min="0" step="5" [(ngModel)]="minutes[t.id]" [attr.aria-label]="t.name + ' minutes'">
              <button (click)="bump(t.id, 15)" aria-label="More">+</button>
            </span>
          </div>
        }
        <textarea class="mt" [(ngModel)]="note" placeholder="What did you cover? (optional)"></textarea>
        <div class="row mt"><button class="pri" (click)="saveLog()" [disabled]="busy()">Save day</button><span class="ok">{{ saved() }}</span></div>
      </div>
      <div>
        <div class="ctop"><h2>Due soon on the board</h2><a routerLink="/board" class="muted">Open board</a></div>
        @for (i of upcoming(); track i.id) {
          <div class="up">
            <input type="checkbox" [checked]="i.done" (change)="toggle(i)" aria-label="Done">
            <span>{{ i.title }} <span class="tag" [style.background]="store.trackColor(i.track_id)">{{ store.trackName(i.track_id) }}</span></span>
            <span class="d" [class.late]="i.due! < today">{{ i.due! < today ? 'Overdue · ' : '' }}{{ fmt(i.due) }}</span>
          </div>
        } @empty { <p class="empty">Nothing open with a due date.</p> }
        <div class="rev card mt">
          <div><b>{{ s()?.cards_due ?? 0 }}</b> revision cards due today</div>
          <a routerLink="/revision"><button class="pri">Start morning revision</button></a>
        </div>
      </div>
      @if (error()) { <p class="alert">{{ error() }}</p> }
    </section>
  }
  `,
  styles: `
    .top{background:var(--panel);padding-block:24px 28px}
    .head{display:flex;flex-wrap:wrap;gap:16px 28px;justify-content:space-between;align-items:flex-end}
    .head p{margin:6px 0 0}
    .reads{display:grid;grid-template-columns:repeat(4,auto);gap:4px 28px}
    .reads b{display:block;font:600 clamp(24px,3vw,34px)/1 var(--display);font-variant-numeric:tabular-nums;white-space:nowrap}
    .reads b small{font-size:.55em;color:var(--mute)}
    .reads span{color:var(--mute);font-size:13px}
    .main{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);gap:24px;margin-top:22px}
    .ctop{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
    .heatwrap{--cs:clamp(16px,4.2vw,44px);display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;margin-top:14px}
    .dows{display:grid;grid-template-rows:repeat(7,var(--cs));gap:4px;font-size:12px;color:var(--mute);align-items:center}
    .heat{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,var(--cs));grid-auto-columns:var(--cs);gap:4px;overflow-x:auto;padding:3px}
    .c{width:var(--cs);height:var(--cs);border-radius:4px;background:var(--cell);border:0;padding:0;min-height:0;cursor:pointer}
    .c.l1,.legend .l1{background:color-mix(in srgb,var(--ink) 25%,var(--cell))}
    .c.l2,.legend .l2{background:color-mix(in srgb,var(--ink) 55%,var(--cell))}
    .c.l3,.legend .l3{background:var(--ink)}
    .c.brk,.legend .brk{box-shadow:inset 0 -4px 0 var(--red)}
    .c.today{outline:2px solid var(--red);outline-offset:1px}
    .c.fut{opacity:.45}
    .c.off{visibility:hidden}
    .legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:12px;font-size:13px;color:var(--mute)}
    .legend i{display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:5px;vertical-align:-2px;background:var(--cell)}
    .gauge{padding-block:12px;border-top:1px solid var(--line)}
    .gauge:first-of-type{border-top:0}
    .gt{display:flex;justify-content:space-between;gap:10px;margin-bottom:6px}
    .gt b{font:600 16px var(--display)}
    .gt span{color:var(--mute);font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
    .gt.sm{margin:6px 0 4px}
    em{color:var(--red);font-style:normal;font-weight:600}
    .mt{margin-top:12px}
    .trk{display:flex;justify-content:space-between;align-items:center;padding-block:8px;border-bottom:1px solid var(--line)}
    .step{display:flex;gap:4px}
    .step button{width:40px;padding:0}
    .step input{width:76px;text-align:center}
    .up{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:10px;align-items:center;padding-block:9px;border-bottom:1px solid var(--line)}
    .up input{width:20px;height:20px;min-height:0;accent-color:var(--ink)}
    .d{font-size:13px;color:var(--mute);white-space:nowrap}
    .d.late{color:var(--red);font-weight:600}
    .rev{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
    .rev b{font:600 26px var(--display)}
    .onboard .lead{font-size:16px}
    .starters{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-top:20px}
    .starters .card{display:grid;gap:8px;align-content:start}
    @media(max-width:900px){.main{grid-template-columns:minmax(0,1fr)}.reads{grid-template-columns:repeat(2,auto)}}
  `,
})
export class DashboardPage implements OnInit {
  store = inject(PlanStore);
  private api = inject(ApiService);
  fmt = fmt; hm = hm; round = Math.round; min = Math.min;

  today = ymd();
  day = ymd();
  minutes: Record<string, number> = {};
  note = '';
  items = signal<Item[]>([]);
  starters = signal<Starter[]>([]);
  busy = signal(false);
  saved = signal('');
  error = signal('');
  s = this.store.summary;

  /** Heat days padded to whole Monday-start weeks. */
  cells = computed<(HeatDay | null)[]>(() => {
    const heat = this.s()?.heat ?? [];
    if (!heat.length) return [];
    const lead = (parse(heat[0].day).getDay() + 6) % 7;
    const out: (HeatDay | null)[] = [...Array(lead).fill(null), ...heat];
    while (out.length % 7) out.push(null);
    return out;
  });
  weeks = computed(() => Math.max(1, this.cells().length / 7));
  upcoming = computed(() => this.items().filter(i => !i.done && i.due).sort((a, b) => a.due!.localeCompare(b.due!)).slice(0, 6));

  async ngOnInit() {
    if (!this.store.plan()) {
      this.starters.set(await this.api.starters());
      return;
    }
    await Promise.all([this.store.refreshSummary(), this.loadLog(), this.loadItems()]).catch(e => this.error.set(errorText(e)));
  }

  level(c: HeatDay) {
    if (!c.minutes) return 'c';
    const r = c.target ? c.minutes / c.target : 1;
    return 'c ' + (r >= 1 ? 'l3' : r >= 0.5 ? 'l2' : 'l1');
  }

  targetFor(d: string) {
    return this.s()?.heat.find(h => h.day === d)?.target ?? 0;
  }

  pickDay(d: string) {
    this.day = d;
    this.loadLog();
    document.getElementById('log')?.scrollIntoView({ behavior: 'smooth' });
  }

  async loadLog() {
    const p = this.store.plan();
    if (!p) return;
    this.saved.set('');
    const log = await this.api.log(p.id, this.day);
    this.minutes = Object.fromEntries(p.tracks.map(t => [t.id, log.minutes[t.id] ?? 0]));
    this.note = log.note;
  }

  async loadItems() {
    const p = this.store.plan();
    if (p) this.items.set(await this.api.items(p.id));
  }

  bump(id: string, by: number) {
    this.minutes[id] = Math.max(0, (+this.minutes[id] || 0) + by);
  }

  async saveLog() {
    const p = this.store.plan()!;
    this.busy.set(true);
    try {
      await this.api.saveLog(p.id, this.day, { minutes: this.minutes, note: this.note });
      this.saved.set(`Saved ${fmt(this.day)}`);
      await this.store.refreshSummary();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  async toggle(i: Item) {
    try {
      const u = await this.api.updateItem(i.id, { done: !i.done });
      this.items.set(this.items().map(x => (x.id === u.id ? u : x)));
      await this.store.refreshSummary();
    } catch (e) {
      this.error.set(errorText(e));
    }
  }

  async useStarter(key: string) {
    this.busy.set(true);
    try {
      const plan = await this.api.fromStarter(key, ymd());
      this.store.upsert(plan);
      this.store.select(plan.id);
      await this.ngOnInit();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
