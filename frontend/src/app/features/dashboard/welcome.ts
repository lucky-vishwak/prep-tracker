import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { TemplateCard } from '../../core/models';
import { PlanWizardService } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { SectionLoader } from '../../shared/loader';
import { TemplateStrip } from '../../shared/template-strip';

const PREVIEWS = [
  { title: 'Every day of the plan', text: 'A square per day, shaded by how much of that day’s target you logged.' },
  { title: 'Tracks', text: 'Hours logged against each track’s target, like DSA and AI.' },
  { title: 'Log a day', text: 'Minutes per track and a note on what you covered.' },
  { title: 'Revision', text: 'Finished topics come back on your revision days at growing gaps, so they stick.' },
];

/** First visit: no plans yet. Start from a template or build your own. */
@Component({
  selector: 'app-welcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TemplateStrip, SectionLoader, RouterLink],
  template: `
    <section class="band">
      <div class="wrap hero">
        <div class="intro">
          <h1>Welcome{{ name() ? ', ' + name() : '' }}</h1>
          <p class="lead">You don't have a plan yet. A plan sets your dates, daily targets and what goes on the board. Pick a way to start and this dashboard fills in.</p>
        </div>
        <div class="cards">
          @if (loading()) {
            <app-section-loader class="tc" label="Loading templates…" />
          }
          @for (t of templates(); track t.key; let first = $first) {
            <article class="tc" [class.rec]="first">
              <app-template-strip />
              <div class="body">
                @if (first) { <span class="tag rec-tag">Recommended</span> }
                <h2>Start from the {{ t.name }} template</h2>
                <p class="muted">{{ t.description }} You can change any of it in the four setup steps.</p>
                <div class="row chips">
                  <span class="pill">{{ t.days }} days</span><span class="pill">{{ t.tracks }} tracks</span>
                  <span class="pill">{{ t.items }} items</span><span class="pill">{{ t.sub_items }} sub-items</span>
                </div>
                <button type="button" class="btn pri" (click)="wizard.open({ mode: 'template', templateKey: t.key })">Use this template</button>
              </div>
            </article>
          }
          <article class="tc">
            <app-template-strip [blank]="true" />
            <div class="body">
              <h2>Build your own plan</h2>
              <p class="muted">Set your own dates, tracks, leave periods and board items, step by step.</p>
              <button type="button" class="btn out" (click)="wizard.open({ mode: 'blank' })">Start blank</button>
            </div>
          </article>
          <article class="tc">
            <div class="ai-strip" aria-hidden="true"><span style="width:82%;opacity:.8"></span><span style="width:64%"></span><span style="width:74%"></span><span class="hot" style="width:40%"></span></div>
            <div class="body">
              <h2>Describe it, and AI drafts it</h2>
              <p class="muted">Write your goal, time and course links in your own words. An agent reads the links and fills in all four steps for you to check.</p>
              <button type="button" class="btn out" (click)="wizard.open({ mode: 'blank', tab: 'ai' })">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2z"/></svg>Create with AI
              </button>
            </div>
          </article>
        </div>
        @if (error()) { <p class="alert">{{ error() }}</p> }
      </div>
    </section>
    <section class="wrap page">
      <h2>What shows up here once you have a plan</h2>
      <div class="previews">
        @for (p of previews; track p.title) {
          <div class="pv">
            <span class="n">{{ $index + 1 }}</span>
            <b>{{ p.title }}</b>
            <span class="muted">{{ p.text }}</span>
          </div>
        }
      </div>
      <p class="muted foot">Plan board and Revision stay empty until a plan is active. You can also manage plans later from <a routerLink="/plans">Plans</a>.</p>
    </section>
  `,
  styles: `
    .hero{padding-block:40px 44px}
    .intro{max-width:720px}
    .intro h1{font-size:40px;line-height:1.05}
    .intro .lead{margin-top:10px;font-size:16px}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:16px;margin-top:28px}
    .ai-strip{background:#0e1012;padding:18px 20px;display:flex;flex-direction:column;gap:7px}
    .ai-strip span{height:8px;border-radius:3px;background:#fff;opacity:.45}
    .ai-strip span.hot{background:var(--red);opacity:1}
    .tc{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
    .tc.rec{border:2px solid var(--ink)}
    .body{padding:20px 22px;display:flex;flex-direction:column;gap:10px;flex:1}
    .body h2{font-size:22px}
    .body .muted{font-size:14px}
    .chips{gap:6px}
    .rec-tag{align-self:flex-start;background:var(--ink);color:var(--on-ink)}
    .body .btn{margin-top:auto;align-self:flex-start;padding:0 20px}
    .hero .alert{margin-top:16px}
    .page{padding-block:36px 64px}
    .previews{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:16px;margin-top:16px}
    .pv{border:1px dashed var(--dash);border-radius:10px;padding:18px;display:flex;flex-direction:column;gap:10px;background:var(--soft)}
    .pv .n{width:28px;height:28px;border-radius:6px;background:var(--surface);border:1px solid var(--line);display:grid;place-items:center;font-size:13px;font-weight:600}
    .pv b{font:600 17px var(--display)}
    .pv .muted{font-size:14px}
    .foot{margin-top:20px;font-size:14px}
    .foot a{color:var(--ink)}
  `,
})
export class Welcome implements OnInit {
  private api = inject(Api);
  private session = inject(Session);
  readonly wizard = inject(PlanWizardService);
  readonly templates = signal<TemplateCard[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly previews = PREVIEWS;
  readonly name = () => (this.session.account()?.profile.display_name || this.session.account()?.name || '').split(' ')[0];

  async ngOnInit() {
    try { this.templates.set(await this.api.templates()); }
    catch (e) { this.error.set(errorText(e)); }
    finally { this.loading.set(false); }
  }
}
