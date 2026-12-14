import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AiRun } from '../../../core/models';
import { SavingDots } from '../../../shared/loader';
import { AI_STYLES, resetTime } from './checks';

/** First run with no LLM keys: points to a free key, or back to the steps. */
@Component({
  selector: 'app-ai-no-keys',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <div class="nk">
      <div class="g" aria-hidden="true">@for (c of cells; track $index) { <span [style.background]="c"></span> }</div>
      <h3 class="big">Connect a model first</h3>
      <p>AI planning runs on your own API keys. Groq and Google AI Studio both have free tiers, and adding one key takes about a minute.</p>
      <div class="btns">
        <a routerLink="/settings/llm" class="b pri" (click)="leave.emit()">Add a free key</a>
        <button type="button" class="b" (click)="manual.emit()">Fill in the steps instead</button>
      </div>
    </div>
  `,
  styles: [AI_STYLES, `
    .nk{flex:1;padding:40px 28px;display:flex;flex-direction:column;align-items:flex-start;gap:16px}
    .g{display:grid;grid-template-columns:repeat(3,12px);gap:5px}
    .g span{width:12px;height:12px;border-radius:3px}
    .big{font-size:24px;line-height:1.15}
    p{margin:0;color:var(--mute);max-width:520px}
    .btns{display:flex;flex-wrap:wrap;gap:10px}
  `],
})
export class AiNoKeys {
  readonly leave = output<void>();
  readonly manual = output<void>();
  readonly cells = ['#e6eaed', '#c3cad0', '#e6eaed', '#c3cad0', '#e8251a', '#c3cad0', '#e6eaed', '#c3cad0', '#e6eaed'];
}

/** Every model in the routing is spent (or the run hit an error). Work so far is kept. */
@Component({
  selector: 'app-ai-failed',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SavingDots],
  template: `
    @let f = run().failure;
    <div class="pad">
      <div class="hd">
        <span class="bang">!</span>
        <div>
          <h3>{{ limits() ? 'Every model in your routing is out of free requests' : 'The run stopped on an error' }}</h3>
          <p class="sub">{{ limits() ? 'It stopped while ' + (f.stage || 'planning') + '.' : f.message }}
            {{ keptText() }}</p>
        </div>
      </div>
      @if (f.exhausted?.length) {
        <div class="ex">
          @for (x of f.exhausted; track $index) {
            <div class="xr">
              <span class="xn"><i [style.background]="x.color"></i><span><b>{{ x.name }}</b><span>{{ x.why }}</span></span></span>
              <span class="xb"><span [style.width.%]="x.outcome === 'daily' || x.outcome === 'skipped' ? 100 : 40"></span></span>
              <span class="xt">{{ x.outcome === 'daily' || x.outcome === 'skipped' ? 'Resets ' + reset(x.reset) : x.outcome === 'rate' ? 'Rate limited' : 'Failed' }}</span>
            </div>
          }
        </div>
      }
      <div class="acts">
        @if (limits() && f.reset) {
          <button type="button" class="b pri" [disabled]="scheduled() || busy()" (click)="schedule.emit()">
            @if (busy()) { <app-saving-dots /> }
            {{ scheduled() ? 'Will finish at ' + reset(run().resume_at || f.reset) + '. You can close this.' : 'Finish automatically at ' + reset(f.reset) }}
          </button>
        } @else {
          <button type="button" class="b pri" [disabled]="busy()" (click)="retry.emit()">@if (busy()) { <app-saving-dots /> } Try again</button>
        }
        <button type="button" class="b out" (click)="byHand.emit()">Finish by hand with what's done</button>
        <a routerLink="/settings/routing" class="link" (click)="leave.emit()">Add another free key or change the routing</a>
      </div>
    </div>
  `,
  styles: [AI_STYLES, `
    .hd{display:flex;align-items:flex-start;gap:12px}
    .bang{flex:none;width:32px;height:32px;border-radius:50%;background:var(--red);color:#fff;display:grid;place-items:center;font-weight:700}
    .ex{border:1px solid var(--line);border-radius:10px;overflow:hidden}
    .xr{display:grid;grid-template-columns:minmax(0,1fr) 120px auto;gap:12px;align-items:center;padding:12px 14px;border-top:1px solid var(--line2)}
    .xr:first-child{border-top:0}
    .xn{display:flex;align-items:center;gap:8px;min-width:0}
    .xn i{flex:none;width:8px;height:8px;border-radius:2px}
    .xn b{display:block;font-weight:600;font-size:14px}
    .xn span span{display:block;font-size:12px;color:var(--mute)}
    .xb{height:6px;border-radius:3px;background:var(--red-bg);overflow:hidden}
    .xb span{display:block;height:100%;background:var(--red)}
    .xt{font-size:13px;white-space:nowrap}
    .acts{display:flex;flex-direction:column;gap:10px;align-items:flex-start}
    .acts .b{white-space:normal;text-align:left;min-height:44px;height:auto;padding:10px 20px}
    @media(max-width:600px){.xr{grid-template-columns:minmax(0,1fr) auto}.xb{display:none}}
  `],
})
export class AiFailed {
  readonly run = input.required<AiRun>();
  readonly busy = input(false);
  readonly schedule = output<void>();
  readonly retry = output<void>();
  readonly byHand = output<void>();
  readonly leave = output<void>();

  readonly limits = computed(() => this.run().failure.kind === 'limits');
  readonly scheduled = computed(() => this.run().status === 'scheduled');
  readonly keptText = computed(() => {
    const k = this.run().failure.kept ?? 0;
    return k ? `The ${k} source${k === 1 ? '' : 's'} it read and what it understood from your text are kept.` : 'What it understood from your text is kept.';
  });
  reset(iso: string) { return resetTime(iso); }
}
