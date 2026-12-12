import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { Api } from '../../core/api';
import { TemplateCard } from '../../core/models';
import { PlanWizardService } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { TemplateStrip } from '../../shared/template-strip';

/** First visit: no plans yet. Start from a template or build your own. */
@Component({
  selector: 'app-welcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TemplateStrip],
  template: `
    <section class="band">
      <div class="wrap hero">
        <h1>Welcome{{ name() ? ', ' + name() : '' }}</h1>
        <p class="lead">Start with a ready plan or build your own. You can change dates, tracks and topics at any time from Plans.</p>
      </div>
    </section>
    <div class="wrap page">
      <div class="cards">
        @for (t of templates(); track t.key) {
          <button type="button" class="tc" (click)="wizard.open({ mode: 'template', templateKey: t.key })">
            <app-template-strip />
            <span class="body">
              <h2>{{ t.name }}</h2>
              <span class="muted">{{ t.description }}</span>
              <span class="facts"><span><b>{{ t.days }}</b> days</span><span><b>{{ t.tracks }}</b> tracks</span><span><b>{{ t.items }}</b> items</span><span><b>{{ t.sub_items }}</b> sub-items</span></span>
              <span class="btn pri">Use this template</span>
            </span>
          </button>
        }
        <button type="button" class="tc" (click)="wizard.open({ mode: 'blank' })">
          <app-template-strip [blank]="true" />
          <span class="body">
            <h2>Build your own plan</h2>
            <span class="muted">Pick dates and daily time, add your own tracks and topics, then choose revision days.</span>
            <span class="facts"><span>4 short steps</span></span>
            <span class="btn out">Start from scratch</span>
          </span>
        </button>
      </div>
      <h2 class="rule what">What you get</h2>
      <div class="grid-auto">
        <div class="card"><h3>Dashboard</h3><p class="muted">Hours against each day's target, a calendar of the whole plan and what is due next.</p></div>
        <div class="card"><h3>Plan board</h3><p class="muted">Every topic with its sub-items and source links. Tick them off as you go.</p></div>
        <div class="card"><h3>Revision</h3><p class="muted">Finished topics come back on your revision days at growing gaps, so they stick.</p></div>
      </div>
    </div>
  `,
  styles: `
    .hero{padding-block:36px 32px}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:18px}
    .tc{display:flex;flex-direction:column;text-align:left;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface);cursor:pointer}
    .tc:hover{border-color:var(--ink)}
    .body{display:grid;gap:10px;padding:20px;flex:1;align-content:start}
    .facts{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px}
    .body .btn{justify-self:start;margin-top:6px}
    .what{margin:40px 0 16px}
    .card h3{margin-bottom:6px}
  `,
})
export class Welcome implements OnInit {
  private api = inject(Api);
  private session = inject(Session);
  readonly wizard = inject(PlanWizardService);
  readonly templates = signal<TemplateCard[]>([]);
  readonly name = () => (this.session.account()?.profile.display_name || this.session.account()?.name || '').split(' ')[0];

  async ngOnInit() { this.templates.set(await this.api.templates()); }
}
