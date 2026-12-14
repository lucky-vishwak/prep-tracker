import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmt } from '../../core/dates';
import { PlanCard, TemplateCard } from '../../core/models';
import { PlanWizardService } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { SavingDots, SectionLoader } from '../../shared/loader';
import { TemplateStrip } from '../../shared/template-strip';

@Component({
  selector: 'app-plans',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TemplateStrip, RouterLink, SavingDots, SectionLoader],
  template: `
    <main class="wrap page">
      <div class="head">
        <div class="intro">
          <h1>Plans</h1>
          <p class="lead">Your active plan drives the dashboard, board and revision. Start a new one from a template or from scratch.</p>
        </div>
        <button type="button" class="btn pri" (click)="wizard.open({ mode: 'blank' })">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New plan</button>
      </div>
      @if (error()) { <p class="alert">{{ error() }}</p> }

      <section class="sec">
        <div class="sh"><h2>Your plans</h2><span class="muted">{{ session.plans().length }} {{ session.plans().length === 1 ? 'plan' : 'plans' }}</span></div>
        <div class="cards">
          @for (p of session.plans(); track p.id) {
            <article class="plan" [class.active]="p.active">
              <div>
                @if (p.active) { <span class="act"><i></i>Active</span> }
                <h3>{{ p.name }}</h3>
                <div class="muted">{{ fmt(p.start, true) }} to {{ fmt(p.end, true) }} · {{ p.plan_day < 1 ? 'starts ' + fmt(p.start) : 'day ' + p.plan_day + ' of ' + p.total_days }}</div>
              </div>
              <div class="tiles">
                <div><b>{{ p.hours_logged }} h</b><span>of {{ p.hours_target }} h logged</span></div>
                <div><b>{{ p.items_done }} / {{ p.items_total }}</b><span>board items done</span></div>
                <div><b>{{ p.days_left }}</b><span>days left</span></div>
              </div>
              <div>
                <div class="stack-bar">
                  @for (t of p.tracks; track t.id) { <div [style.width.%]="p.hours_target ? t.hours / p.hours_target * 100 : 0" [style.background]="t.color"></div> }
                </div>
                <div class="legend">
                  @for (t of p.tracks; track t.id) { <span><i [style.background]="t.color"></i>{{ t.name }} {{ t.hours }}/{{ t.target_hours }} h</span> }
                </div>
              </div>
              <div class="acts">
                @if (p.active) {
                  <a class="btn pri sm" routerLink="/dashboard">Open dashboard</a>
                } @else {
                  <button type="button" class="btn pri sm" [disabled]="!!busy()" (click)="activate(p)">
                    @if (busy() === 'activate:' + p.id) { <app-saving-dots /> } Make active</button>
                }
                <button type="button" class="btn sm" (click)="wizard.open({ mode: 'edit', planId: p.id })">Edit plan</button>
                <button type="button" class="btn sm" [disabled]="!!busy()" (click)="duplicate(p)">
                  @if (busy() === 'duplicate:' + p.id) { <app-saving-dots /> } Duplicate</button>
                <button type="button" class="btn sm ghost del" [disabled]="!!busy()" (click)="remove(p)">
                  @if (busy() === 'delete:' + p.id) { <app-saving-dots /> } {{ confirming() === p.id ? 'Delete for good?' : 'Delete' }}</button>
              </div>
            </article>
          }
          <button type="button" class="new" (click)="wizard.open({ mode: 'blank' })">
            <span class="plus"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span>
            <b>Start another plan</b>
            <span>Only one plan is active at a time. You can switch from here.</span>
          </button>
        </div>
      </section>

      <section class="sec tpl">
        <div class="sh"><h2>Templates</h2><span class="muted">Prefilled plans you can change before you start</span></div>
        <div class="cards">
          @if (loadingTemplates()) { <app-section-loader label="Loading templates…" /> }
          @for (t of templates(); track t.key) {
            <article class="tc">
              <app-template-strip />
              <div class="body">
                <h3>{{ t.name }}</h3>
                <p class="muted">{{ t.description }}</p>
                <div class="row chips"><span class="pill">{{ t.days }} days</span><span class="pill">{{ t.tracks }} tracks</span><span class="pill">{{ t.items }} items</span><span class="pill">{{ t.sub_items }} sub-items</span></div>
                <button type="button" class="btn out sm" (click)="wizard.open({ mode: 'template', templateKey: t.key })">Use template</button>
              </div>
            </article>
          }
          <article class="tc">
            <app-template-strip [blank]="true" />
            <div class="body">
              <h3>Blank plan</h3>
              <p class="muted">Set your own dates, tracks and board items, step by step.</p>
              <button type="button" class="btn out sm" (click)="wizard.open({ mode: 'blank' })">Start blank</button>
            </div>
          </article>
        </div>
      </section>
    </main>
  `,
  styles: `
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px}
    .intro{max-width:640px}
    .intro h1{font-size:40px;line-height:1.05}
    .head .btn{padding:0 20px}
    .sec{margin-top:32px}
    .sec.tpl{margin-top:40px}
    .sh{display:flex;justify-content:space-between;align-items:baseline;gap:12px;border-bottom:2px solid var(--ink);padding-bottom:8px}
    .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(380px,100%),1fr));gap:16px;margin-top:16px}
    .plan{border:1px solid var(--line);border-radius:12px;padding:20px 22px;display:flex;flex-direction:column;gap:14px;background:var(--surface)}
    .plan.active{border:2px solid var(--ink)}
    .act{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--on-ink);background:var(--ink);border-radius:10px;padding:2px 10px}
    .act i{width:6px;height:6px;border-radius:50%;background:var(--red)}
    .plan h3{margin-top:10px;font-size:22px;line-height:1.15}
    .plan h3:first-child{margin-top:0}
    .plan .muted{margin-top:4px}
    .tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
    .tiles div{background:var(--panel2);border-radius:8px;padding:10px 12px}
    .tiles b{display:block;font:600 20px var(--display)}
    .tiles span{font-size:12px;color:var(--mute)}
    .stack-bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--cell)}
    .legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:8px;font-size:12px;color:var(--mute)}
    .legend span{display:flex;align-items:center;gap:6px}
    .legend i{width:8px;height:8px;border-radius:50%}
    .acts{display:flex;flex-wrap:wrap;gap:8px;border-top:1px solid var(--line2);padding-top:14px}
    .acts .btn{height:40px;padding:0 16px;font-size:14px}
    .del{color:var(--red-ink)}
    .new{min-height:260px;border:2px dashed var(--line);border-radius:12px;background:var(--soft);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:var(--mute);cursor:pointer}
    .new:hover{border-color:var(--ink)}
    .plus{width:48px;height:48px;border-radius:50%;background:var(--surface);border:1px solid var(--line);display:grid;place-items:center;color:var(--ink)}
    .new b{font:600 17px var(--display);color:var(--ink)}
    .new span:last-child{font-size:13px;max-width:260px;text-align:center}
    .tc{border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column;background:var(--surface)}
    .body{padding:18px 20px;display:flex;flex-direction:column;gap:10px;flex:1}
    .body h3{font-size:19px}
    .body .muted{font-size:14px}
    .chips{gap:6px}
    .body .btn{margin-top:auto;align-self:flex-start;height:40px;padding:0 16px;font-size:14px}
  `,
})
export class PlansPage implements OnInit {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly wizard = inject(PlanWizardService);
  readonly templates = signal<TemplateCard[]>([]);
  /** "<action>:<plan id>" while that action runs. */
  readonly busy = signal('');
  readonly loadingTemplates = signal(true);
  readonly error = signal('');
  readonly confirming = signal<string | null>(null);
  readonly fmt = fmt;

  async ngOnInit() {
    try { this.templates.set(await this.api.templates()); } catch (e) { this.error.set(errorText(e)); } finally { this.loadingTemplates.set(false); }
  }

  private async run(key: string, action: () => Promise<unknown>) {
    this.busy.set(key);
    this.error.set('');
    try {
      await action();
      await this.session.reloadPlans();
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(''); }
  }

  duplicate(p: PlanCard) { this.run('duplicate:' + p.id, () => this.api.duplicatePlan(p.id)); }
  activate(p: PlanCard) { this.run('activate:' + p.id, () => this.api.activatePlan(p.id)); }

  remove(p: PlanCard) {
    if (this.confirming() !== p.id) {
      this.confirming.set(p.id);
      setTimeout(() => this.confirming.update(c => (c === p.id ? null : c)), 3000);
      return;
    }
    this.confirming.set(null);
    this.run('delete:' + p.id, () => this.api.deletePlan(p.id));
  }
}
