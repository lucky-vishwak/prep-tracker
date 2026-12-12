import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmt } from '../../core/dates';
import { PlanCard, TemplateCard } from '../../core/models';
import { PlanWizardService } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { TemplateStrip } from '../../shared/template-strip';

@Component({
  selector: 'app-plans',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TemplateStrip],
  template: `
    <section class="band">
      <div class="wrap head">
        <div>
          <h1>Plans</h1>
          <p class="lead">The active plan drives the dashboard, board and revision. Edit a plan to change its dates, tracks, topics or revision days.</p>
        </div>
        <button type="button" class="btn pri" (click)="wizard.open({ mode: 'blank' })">+ New plan</button>
      </div>
    </section>
    <div class="wrap page">
      @if (error()) { <p class="alert">{{ error() }}</p> }
      <h2 class="rule">Your plans</h2>
      <div class="cards">
        @for (p of session.plans(); track p.id) {
          <article class="card plan" [class.active]="p.active">
            <div class="between">
              <h3>{{ p.name }}</h3>
              @if (p.active) { <span class="tag act">Active</span> }
            </div>
            <p class="muted">{{ fmt(p.start) }} – {{ fmt(p.end, true) }} · day {{ p.plan_day }} of {{ p.total_days }}</p>
            <div class="nums">
              <div class="stat"><b>{{ p.hours_logged }}<small> / {{ p.hours_target }} h</small></b><span>Hours</span></div>
              <div class="stat"><b>{{ p.items_done }}<small> / {{ p.items_total }}</small></b><span>Topics</span></div>
            </div>
            <div class="tracks">
              @for (t of p.tracks; track t.id) {
                <div class="t">
                  <span class="row"><i class="dot" [style.background]="t.color"></i>{{ t.name }}</span>
                  <div class="bar thin"><i [style.width.%]="t.target_hours ? (t.hours / t.target_hours) * 100 : 0" [style.background]="t.color"></i></div>
                </div>
              }
            </div>
            <div class="row acts">
              <button type="button" class="btn sm out" (click)="wizard.open({ mode: 'edit', planId: p.id })">Edit plan</button>
              <button type="button" class="btn sm" [disabled]="busy()" (click)="duplicate(p)">Duplicate</button>
              @if (!p.active) { <button type="button" class="btn sm" [disabled]="busy()" (click)="activate(p)">Activate</button> }
              <button type="button" class="btn sm ghost del" [disabled]="busy()" (click)="remove(p)">{{ confirming() === p.id ? 'Delete for good?' : 'Delete' }}</button>
            </div>
          </article>
        }
        <button type="button" class="card new" (click)="wizard.open({ mode: 'blank' })">
          <span class="plus" aria-hidden="true">+</span>
          <b>Start another plan</b>
          <span class="muted">Dates, tracks, topics and revision days in four steps.</span>
        </button>
      </div>

      <h2 class="rule tpl">Templates</h2>
      <div class="cards">
        @for (t of templates(); track t.key) {
          <button type="button" class="tc" (click)="wizard.open({ mode: 'template', templateKey: t.key })">
            <app-template-strip />
            <span class="body">
              <b>{{ t.name }}</b>
              <span class="muted">{{ t.days }} days · {{ t.tracks }} tracks · {{ t.items }} items · {{ t.sub_items }} sub-items</span>
              <span class="muted">{{ t.description }}</span>
            </span>
          </button>
        }
        <button type="button" class="tc" (click)="wizard.open({ mode: 'blank' })">
          <app-template-strip [blank]="true" />
          <span class="body"><b>Blank plan</b><span class="muted">Start empty and add your own tracks and topics.</span></span>
        </button>
      </div>
    </div>
  `,
  styles: `
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px;padding-block:28px}
    .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr));gap:18px;margin:18px 0 0}
    .plan{display:grid;gap:12px;align-content:start}
    .plan.active{border:2px solid var(--ink)}
    .act{background:var(--ink);color:var(--on-ink)}
    .nums{display:flex;gap:32px}
    .nums .stat b{font-size:26px}
    .tracks{display:grid;gap:8px;font-size:14px}
    .t{display:grid;grid-template-columns:minmax(0,130px) minmax(0,1fr);gap:10px;align-items:center}
    .acts{padding-top:8px;border-top:1px solid var(--line2)}
    .del{color:var(--red-ink)}
    .new{border:2px dashed var(--line);background:none;display:grid;place-content:center;justify-items:center;gap:6px;min-height:240px;cursor:pointer;text-align:center}
    .new:hover{border-color:var(--ink)}
    .plus{font:300 40px/1 var(--display)}
    .tpl{margin-top:44px}
    .tc{display:flex;flex-direction:column;text-align:left;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface);cursor:pointer}
    .tc:hover{border-color:var(--ink)}
    .body{display:grid;gap:6px;padding:16px 18px}
  `,
})
export class PlansPage implements OnInit {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly wizard = inject(PlanWizardService);
  readonly templates = signal<TemplateCard[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly confirming = signal<string | null>(null);
  readonly fmt = fmt;

  async ngOnInit() {
    try { this.templates.set(await this.api.templates()); } catch (e) { this.error.set(errorText(e)); }
  }

  private async run(action: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
      await this.session.reloadPlans();
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  duplicate(p: PlanCard) { this.run(() => this.api.duplicatePlan(p.id)); }
  activate(p: PlanCard) { this.run(() => this.api.activatePlan(p.id)); }

  remove(p: PlanCard) {
    if (this.confirming() !== p.id) {
      this.confirming.set(p.id);
      setTimeout(() => this.confirming.update(c => (c === p.id ? null : c)), 3000);
      return;
    }
    this.confirming.set(null);
    this.run(() => this.api.deletePlan(p.id));
  }
}
