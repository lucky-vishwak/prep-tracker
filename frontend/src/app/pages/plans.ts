import { Component, OnInit, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../core/api.service';
import { errorText } from '../core/auth.interceptor';
import { addDays, fmt, ymd } from '../core/dates';
import { PlanExport, PlanIn, Starter } from '../core/models';
import { PlanStore } from '../core/plan-store';

const blank = (): PlanIn => ({
  name: 'New plan', start: ymd(), target: addDays(ymd(), 59), weekday_minutes: 120, weekend_minutes: 300,
  gaps: [1, 3, 7, 14, 30], tracks: [{ name: 'Main', color: '#2b59ff', target_hours: 100 }], periods: [],
});

@Component({
  selector: 'app-plans',
  imports: [FormsModule],
  template: `
  <section class="wrap page">
    <div class="head">
      <h1>Plans</h1>
      <div class="row">
        <button (click)="startNew()">New blank plan</button>
        @for (s of starters(); track s.key) { <button (click)="fromStarter(s.key)">From template: {{ s.name }}</button> }
      </div>
    </div>

    <div class="list">
      @for (p of store.plans(); track p.id) {
        <button class="pl card" [class.on]="!creating() && p.id === store.plan()?.id" (click)="edit(p.id)">
          <b>{{ p.name }}</b><span class="muted">{{ fmt(p.start) }} to {{ fmt(p.target) }} · {{ p.tracks.length }} tracks</span>
        </button>
      }
    </div>

    @if (error()) { <p class="alert">{{ error() }}</p> }

    @if (form) {
      <form class="card editor" (ngSubmit)="save()">
        <h2>{{ creating() ? 'New plan' : 'Settings' }}</h2>
        <div class="fields">
          <label>Plan name<input name="name" [(ngModel)]="form.name" required></label>
          <label>Start date<input name="start" type="date" [(ngModel)]="form.start" required></label>
          <label>Target date<input name="target" type="date" [(ngModel)]="form.target" required></label>
          <label>Weekday target (min)<input name="wd" type="number" min="0" step="15" [(ngModel)]="form.weekday_minutes"></label>
          <label>Weekend target (min)<input name="we" type="number" min="0" step="15" [(ngModel)]="form.weekend_minutes"></label>
          <label>Revision gaps (days)<input name="gaps" [(ngModel)]="gapsText" placeholder="1,3,7,14,30"></label>
        </div>

        <h3>Tracks</h3>
        <div class="tbl">
          <span class="muted">Name</span><span class="muted">Colour</span><span class="muted">Target hours</span><span></span>
          @for (t of form.tracks; track $index) {
            <input [name]="'tn' + $index" [(ngModel)]="t.name" required aria-label="Track name">
            <input [name]="'tc' + $index" type="color" [(ngModel)]="t.color" aria-label="Colour">
            <input [name]="'th' + $index" type="number" min="0" [(ngModel)]="t.target_hours" aria-label="Target hours">
            <button type="button" class="ghost danger" (click)="form.tracks.splice($index, 1)">Remove</button>
          }
        </div>
        <button type="button" (click)="form.tracks.push({ name: 'New track', color: '#14a37f', target_hours: 0 })">Add track</button>

        <h3>Special periods <span class="muted">(leave, holidays: a different daily target)</span></h3>
        <div class="tbl per">
          <span class="muted">Label</span><span class="muted">From</span><span class="muted">To</span><span class="muted">Min/day</span><span></span>
          @for (p of form.periods; track $index) {
            <input [name]="'pl' + $index" [(ngModel)]="p.label" aria-label="Label">
            <input [name]="'ps' + $index" type="date" [(ngModel)]="p.start" aria-label="From">
            <input [name]="'pe' + $index" type="date" [(ngModel)]="p.end" aria-label="To">
            <input [name]="'pm' + $index" type="number" min="0" step="15" [(ngModel)]="p.minutes" aria-label="Minutes per day">
            <button type="button" class="ghost danger" (click)="form.periods.splice($index, 1)">✕</button>
          }
        </div>
        <button type="button" (click)="form.periods.push({ label: '', start: today, end: today, minutes: 600 })">Add period</button>

        <div class="row foot">
          <button class="pri" type="submit" [disabled]="busy()">{{ creating() ? 'Create plan' : 'Save settings' }}</button>
          @if (!creating()) {
            <button type="button" class="danger" (click)="remove()">{{ confirmDel() ? 'Delete plan and all its data?' : 'Delete plan' }}</button>
          } @else {
            <button type="button" (click)="cancelNew()">Cancel</button>
          }
          <span class="ok">{{ msg() }}</span>
        </div>
      </form>
    }

    <div class="card io">
      <h2>Import or export</h2>
      <p class="muted">Export copies the current plan and its board as JSON. Paste JSON in the same shape and import it as a new plan,
        for example one Claude writes for your next goal.</p>
      <textarea [(ngModel)]="json" name="json" spellcheck="false"></textarea>
      <div class="row">
        <button (click)="exportPlan()" [disabled]="!store.plan()">Export current plan</button>
        <button class="pri" (click)="importPlan()" [disabled]="!json.trim()">Import as new plan</button>
        <button (click)="copy()" [disabled]="!json.trim()">Copy</button>
        <span class="ok">{{ ioMsg() }}</span>
      </div>
    </div>
  </section>
  `,
  styles: `
    .head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
    .list{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;margin-top:20px}
    .pl{text-align:left;display:grid;gap:4px;background:var(--bg)}
    .pl.on{border:2px solid var(--ink)}
    .editor,.io{margin-top:24px;display:grid;gap:14px}
    .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
    .tbl{display:grid;grid-template-columns:minmax(0,1.5fr) 64px minmax(0,1fr) auto;gap:8px;align-items:center}
    .tbl.per{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr) 90px auto}
    .tbl input[type=color]{padding:2px;width:64px}
    .foot{border-top:1px solid var(--line);padding-top:14px}
    .io textarea{min-height:160px;font:13px/1.45 ui-monospace,Menlo,monospace}
    @media(max-width:640px){.tbl.per{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.tbl.per>span{display:none}}
  `,
})
export class PlansPage implements OnInit {
  store = inject(PlanStore);
  private api = inject(ApiService);
  private router = inject(Router);
  fmt = fmt;
  today = ymd();

  /** ?new=1 opens a blank plan form */
  new = input<string>();

  starters = signal<Starter[]>([]);
  creating = signal(false);
  busy = signal(false);
  confirmDel = signal(false);
  error = signal('');
  msg = signal('');
  ioMsg = signal('');
  form: PlanIn | null = null;
  gapsText = '';
  json = '';

  async ngOnInit() {
    this.starters.set(await this.api.starters().catch(() => []));
    if (this.new() || !this.store.plan()) this.startNew(); else this.edit(this.store.plan()!.id);
  }

  edit(id: string) {
    this.store.select(id);
    const p = this.store.plan()!;
    this.creating.set(false);
    this.confirmDel.set(false);
    this.msg.set('');
    this.form = structuredClone({ name: p.name, start: p.start, target: p.target, weekday_minutes: p.weekday_minutes,
      weekend_minutes: p.weekend_minutes, gaps: p.gaps, tracks: p.tracks, periods: p.periods });
    this.gapsText = p.gaps.join(',');
  }

  startNew() {
    this.creating.set(true);
    this.form = blank();
    this.gapsText = this.form.gaps.join(',');
  }

  cancelNew() {
    const p = this.store.plan();
    if (p) this.edit(p.id); else this.form = null;
  }

  private body(): PlanIn {
    const gaps = this.gapsText.split(',').map(x => parseInt(x, 10)).filter(x => x > 0);
    return { ...this.form!, gaps: gaps.length ? gaps : [1, 3, 7, 14, 30] };
  }

  private async run(fn: () => Promise<void>) {
    this.busy.set(true);
    this.error.set('');
    try { await fn(); } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  save() {
    this.run(async () => {
      const plan = this.creating()
        ? await this.api.createPlan(this.body())
        : await this.api.updatePlan(this.store.plan()!.id, this.body());
      this.store.upsert(plan);
      this.store.select(plan.id);
      await this.store.refreshSummary();
      this.edit(plan.id);
      this.msg.set('Saved');
    });
  }

  remove() {
    if (!this.confirmDel()) { this.confirmDel.set(true); return; }
    const id = this.store.plan()!.id;
    this.run(async () => {
      await this.api.deletePlan(id);
      this.store.remove(id);
      await this.store.refreshSummary();
      const p = this.store.plan();
      if (p) this.edit(p.id); else this.startNew();
    });
  }

  fromStarter(key: string) {
    this.run(async () => {
      const plan = await this.api.fromStarter(key, ymd());
      this.store.upsert(plan);
      this.store.select(plan.id);
      await this.store.refreshSummary();
      this.router.navigate(['/dashboard']);
    });
  }

  exportPlan() {
    this.run(async () => {
      this.json = JSON.stringify(await this.api.exportPlan(this.store.plan()!.id), null, 2);
      this.ioMsg.set('Exported');
    });
  }

  importPlan() {
    let data: PlanExport;
    try { data = JSON.parse(this.json); } catch { this.ioMsg.set('That is not valid JSON.'); return; }
    this.run(async () => {
      const plan = await this.api.importPlan(data);
      this.store.upsert(plan);
      this.store.select(plan.id);
      await this.store.refreshSummary();
      this.edit(plan.id);
      this.ioMsg.set(`Imported "${plan.name}"`);
    });
  }

  async copy() {
    try { await navigator.clipboard.writeText(this.json); this.ioMsg.set('Copied'); } catch { this.ioMsg.set('Copy failed; select the text instead.'); }
  }
}
