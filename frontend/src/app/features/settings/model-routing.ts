import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { Cond, Flow, FlowNode, Job, LlmFull, RouteTest, Routing } from '../../core/models';
import { resetTime } from '../plans/ai/checks';
import { SavingDots, SkeletonRows } from '../../shared/loader';

type Strategy = Flow['strategy'];
const CONDS: [Cond, string][] = [['rate', 'Rate limit'], ['daily', 'Daily limit'], ['timeout', 'Timeout 30 s'], ['error', 'Error'], ['bad', 'Bad output']];
const STRATEGIES: [Strategy, string, string][] = [
  ['order', 'In order', 'Always try the first model; move down the list only when it fails'],
  ['spread', 'Spread the load', 'Requests take turns so no single key hits its per-minute limit'],
  ['size', 'By input size', 'Long inputs go to models with big context windows, short ones to fast models'],
];
const HELP: Record<Strategy, string> = {
  order: 'Every request starts at the top. It moves to the next model only when one of the reasons on the arrow happens.',
  spread: 'Requests are shared between the models in the box. If one is limited, the others take its share, then the fallbacks below run.',
  size: 'The agent measures the input first. Long inputs take the left path; short ones the right path.',
};
const BIG = 1000;

function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)) as T; }
function newNode(id: string, share = 20): FlowNode {
  return { config_id: id, conds: { rate: true, daily: true, timeout: true, error: true, bad: false }, share };
}

@Component({
  selector: 'app-model-routing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SavingDots, SkeletonRows],
  template: `
    <div class="mr">
      <div class="head">
        <div class="ht">
          <h2>Model routing</h2>
          <p>A default routing is set for you: every job starts with Groq, then falls back to Gemini (long context) and OpenRouter. Change it only if you want to. Nothing here uses a request until a job runs.</p>
        </div>
        <span class="row">
          <button type="button" class="btn out" (click)="reset()" [disabled]="!routing()">Reset to default</button>
          <button type="button" class="btn ink" (click)="test()" [disabled]="testing() || !canTest()" [title]="testTitle()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>
            @if (testing()) { Testing<app-saving-dots /> } @else { Test this flow }
          </button>
        </span>
      </div>

      @if (error()) { <p class="alert" role="alert">{{ error() }}</p> }

      @if (loading()) {
        <app-skeleton-rows label="Loading routing" />
      } @else if (!configs().length) {
        <div class="none">
          <b>No model keys yet</b>
          <span>Routing decides which of your keys each job uses. Add a free key first.</span>
          <a routerLink="/settings/llm" class="btn ink">Add a free key</a>
        </div>
      } @else {
        <section aria-label="Usage today" class="usage">
          @for (u of usage(); track u.id) {
            <div class="uc" [style.background]="u.out ? '#fdf8f7' : null">
              <div class="ut">
                <span class="un"><span class="sq" [style.background]="u.color"></span><span class="ell">{{ u.name }}</span></span>
                <span class="chip" [class]="'chip ' + u.tone">{{ u.state }}</span>
              </div>
              <span class="sm">{{ u.model }}</span>
              <span class="bar"><span [style.width.%]="u.pct" [class]="u.tone"></span></span>
              <span class="sm">{{ u.text }}</span>
            </div>
          }
        </section>

        <section class="flow-sec">
          <div role="tablist" aria-label="Jobs" class="tabs">
            @for (j of jobs(); track j.key) {
              <button type="button" role="tab" [attr.aria-selected]="j.key === job()" [class.on]="j.key === job()" (click)="pickJob(j.key)">
                <span class="tl">{{ j.label }}</span><span class="ts">{{ j.sub }}</span>
              </button>
            }
          </div>

          @if (flow(); as f) {
            <div class="needs-row">
              <p class="needs">{{ jobInfo()?.needs }}</p>
              <span role="group" aria-label="How models are picked" class="seg">
                @for (t of strategies; track t[0]) {
                  <button type="button" [attr.aria-pressed]="f.strategy === t[0]" [class.on]="f.strategy === t[0]" [title]="t[2]" (click)="setStrategy(t[0])">{{ t[1] }}</button>
                }
              </span>
            </div>
            <p class="shelp">{{ help[f.strategy] }}</p>

            <div class="canvas">
              <div class="start"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>{{ jobInfo()?.label }} starts</div>
              <span class="vl"></span>

              @if (f.strategy === 'size') {
                <div class="col">
                  <div class="q">Is the input longer than
                    <select class="sel" [value]="f.threshold" (change)="setThreshold($any($event.target).value)" aria-label="Token limit">
                      <option value="8">8k tokens</option><option value="32">32k tokens</option><option value="100">100k tokens</option>
                    </select>?
                  </div>
                  <span class="vl s"></span>
                </div>
              }

              <div class="lanes" [style.grid-template-columns]="'repeat(' + f.lanes.length + ', minmax(0, 1fr))'">
                @for (lane of f.lanes; track $index; let li = $index) {
                  <div class="lane">
                    @if (f.strategy === 'size') {
                      <div class="ll" [style.background]="li === 0 ? '#1a5fd1' : '#b4470a'">{{ li === 0 ? 'Yes: long input' : 'No: short input' }}</div>
                    }
                    @if (f.strategy === 'spread') { <div class="lh">Requests take turns between these, by share</div> }
                    <div class="group" [class.spread]="f.strategy === 'spread'"
                      [style.grid-template-columns]="'repeat(' + (f.strategy === 'spread' ? clamp(lane.length) : 1) + ', minmax(0, 1fr))'">
                      @for (n of lane; track n.config_id; let ni = $index; let last = $last) {
                        @let v = view(n, li, ni);
                        <div>
                          <div class="node" [class.pulse]="v.now" [style.border-color]="v.border" [style.background]="v.out ? '#fdf8f7' : null" [style.opacity]="v.out && !v.inTest ? .8 : 1">
                            <span class="rank" [style.background]="v.color">{{ f.strategy === 'spread' ? '' : ni + 1 }}</span>
                            <span class="nb">
                              <b class="ell">{{ v.model }}</b>
                              <span class="sm">{{ v.meta }}</span>
                              <span class="bar thin"><span [style.width.%]="v.pct" [class]="v.tone"></span></span>
                              @if (f.strategy === 'spread') {
                                <label class="share">Share<input type="number" min="0" max="100" step="10" [value]="n.share" (change)="setShare(li, ni, +$any($event.target).value)" [attr.aria-label]="'Share for ' + v.model">%</label>
                              }
                              @if (v.warn && !v.inTest) { <span class="warn" [style.color]="v.out ? '#b3261e' : '#7a4800'">{{ v.warn }}</span> }
                              @if (v.test) { <span class="tres" [style.color]="v.testColor">{{ v.test }}</span> }
                            </span>
                            <span class="acts">
                              <button type="button" class="ico" (click)="move(li, ni, -1)" [disabled]="ni === 0" [attr.aria-label]="'Move ' + v.model + ' up'">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                              </button>
                              <button type="button" class="ico" (click)="move(li, ni, 1)" [disabled]="last" [attr.aria-label]="'Move ' + v.model + ' down'">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7"/></svg>
                              </button>
                              <button type="button" class="ico" (click)="removeNode(li, ni)" [attr.aria-label]="'Remove ' + v.model">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                              </button>
                            </span>
                          </div>
                          @if (f.strategy !== 'spread' && !last) {
                            <div class="edge">
                              <span class="vl xs"></span>
                              <div class="conds">
                                <span class="nw">Next when</span>
                                @for (c of conds; track c[0]) {
                                  <button type="button" class="cond" [class.on]="n.conds[c[0]]" [attr.aria-pressed]="n.conds[c[0]]" (click)="toggleCond(li, ni, c[0])">{{ c[1] }}</button>
                                }
                              </div>
                              <span class="vl xs"></span>
                              <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true" class="arrow"><path d="M0 0h12L6 8z" fill="#69727b"/></svg>
                            </div>
                          }
                        </div>
                      }
                    </div>
                    @if (!lane.length) { <div class="empty">No model here yet. Jobs on this path will fail.</div> }
                    <div class="add">
                      <select class="sel grow" [value]="addPick()[li] || ''" (change)="pickAdd(li, $any($event.target).value)" aria-label="Model to add">
                        <option value="">Pick a model to add…</option>
                        @for (o of options(li); track o.id) { <option [value]="o.id" [disabled]="!!o.bad">{{ o.label }}{{ o.bad ? ' (' + o.bad + ')' : '' }}</option> }
                      </select>
                      <button type="button" class="btn dash" (click)="add(li)">+ Add model</button>
                    </div>
                  </div>
                }
              </div>

              <span class="vl" style="margin-top:10px"></span>
              <div class="final">
                <b>If every model fails</b>
                <select class="sel" [value]="f.final" (change)="setFinal($any($event.target).value)" aria-label="If every model fails">
                  <option value="pause">Pause and tell me</option>
                  <option value="retry">Finish when the first limit resets</option>
                  <option value="stop">Stop with an error</option>
                </select>
              </div>
            </div>

            @if (result(); as r) {
              <div role="status" class="result" [class.bad]="!r.ok">{{ resultText(r) }}</div>
            }
          }
        </section>

        <div class="foot">
          <span class="st" [style.color]="saveColor()">{{ saveText() }}</span>
          <span class="row">
            <button type="button" class="btn out lg" (click)="discard()" [disabled]="!dirty() || saving()">Discard</button>
            <button type="button" class="btn ink lg" (click)="save()" [disabled]="saving() || !dirty()">
              @if (saving()) { Saving<app-saving-dots /> } @else { Save routing }
            </button>
          </span>
        </div>
      }
    </div>
  `,
  styles: `
    .mr{display:flex;flex-direction:column;gap:22px}
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px}
    .ht{max-width:640px}
    h2{margin:0;font-family:'Inter Tight',sans-serif;font-weight:600;font-size:24px}
    .ht p{margin:4px 0 0;color:var(--muted);font-size:14px}
    .row{display:flex;flex-wrap:wrap;gap:8px}
    .btn{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 14px;border-radius:7px;font:inherit;font-size:14px;font-weight:500;cursor:pointer;text-decoration:none;white-space:nowrap}
    .btn.out{border:1px solid var(--line);background:var(--surface);color:var(--ink)}
    .btn.out:hover:not(:disabled){background:var(--panel2)}
    .btn.ink{border:0;background:var(--ink);color:var(--on-ink);font-weight:600;padding:0 16px}
    .btn.lg{height:44px;padding:0 18px}
    .btn.ink.lg{padding:0 22px}
    .btn.dash{height:38px;padding:0 12px;border:1px dashed #69727b;background:var(--surface);color:var(--ink);font-size:13px;font-weight:600}
    .btn:disabled{opacity:.5;cursor:default}
    .alert{margin:0}
    .none{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:20px;border:1px solid var(--line);border-radius:10px;background:var(--panel2)}
    .none span{color:var(--muted);font-size:14px}
    .usage{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(210px,100%),1fr));gap:10px}
    .uc{border:1px solid var(--line);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:6px;background:var(--surface)}
    .ut{display:flex;justify-content:space-between;align-items:center;gap:8px}
    .un{display:flex;align-items:center;gap:7px;min-width:0;font-weight:600;font-size:14px}
    .sq{flex:none;width:9px;height:9px;border-radius:2px}
    .ell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .chip{font-size:11px;font-weight:600;border-radius:9px;padding:1px 8px;white-space:nowrap}
    .chip.ok{background:#e3f4ee;color:#0b6b51}
    .chip.near{background:#fff4e0;color:#7a4800}
    .chip.out{background:#fdecea;color:#b3261e}
    .sm{font-size:12px;color:var(--muted)}
    .bar{height:6px;border-radius:3px;background:#e6eaed;overflow:hidden}
    .bar.thin{height:4px;border-radius:2px}
    .bar>span{display:block;height:100%;background:#0f8a68}
    .bar>span.near{background:#d98a00}
    .bar>span.out{background:#e8251a}
    .flow-sec{display:flex;flex-direction:column;gap:16px}
    .tabs{display:flex;flex-wrap:wrap;gap:6px;border-bottom:1px solid var(--line)}
    .tabs button{display:flex;flex-direction:column;align-items:flex-start;gap:1px;padding:8px 14px 10px;border:0;border-bottom:3px solid transparent;margin-bottom:-1px;background:transparent;font:inherit;text-align:left;cursor:pointer;color:var(--muted)}
    .tabs button.on{border-bottom-color:var(--ink);color:var(--ink)}
    .tl{font-weight:600;font-size:14px}
    .ts{font-size:12px;color:var(--muted)}
    .needs-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
    .needs{margin:0;font-size:14px;color:var(--muted);max-width:560px}
    .seg{display:flex;padding:3px;background:var(--panel2);border:1px solid var(--line);border-radius:8px}
    .seg button{height:36px;padding:0 14px;border:0;border-radius:6px;background:transparent;color:var(--ink);font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
    .seg button.on{background:var(--ink);color:var(--on-ink)}
    .shelp{margin:-6px 0 0;font-size:13px;color:var(--ink2, #2a2f34)}
    .canvas{background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:20px;display:flex;flex-direction:column;align-items:center}
    .start{display:flex;align-items:center;gap:10px;padding:10px 16px;border-radius:22px;background:#0e1012;color:#fff;font-size:14px;font-weight:600}
    .vl{width:2px;height:22px;background:#69727b;display:block}
    .vl.s{height:18px}
    .vl.xs{height:10px}
    .col{display:flex;flex-direction:column;align-items:center}
    .q{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;padding:12px 16px;border:2px solid var(--ink);border-radius:10px;background:var(--surface);font-size:14px;font-weight:600}
    .sel{font:inherit;font-size:14px;height:36px;padding:0 8px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink)}
    .sel.grow{flex:1;min-width:0;font-size:13px;height:38px;border-radius:7px}
    .lanes{width:100%;display:grid;gap:16px;align-items:start}
    .lane{display:flex;flex-direction:column;align-items:stretch;min-width:0}
    .ll{align-self:center;font-size:12px;font-weight:700;border-radius:10px;padding:2px 10px;color:#fff;margin-bottom:8px}
    .lh{align-self:center;font-size:12px;color:var(--muted);margin-bottom:8px}
    .group{display:grid;gap:0}
    .group.spread{gap:10px;border:2px dashed #69727b;border-radius:12px;padding:12px}
    .node{border:2px solid var(--ink);border-radius:10px;background:var(--surface);padding:10px 12px;display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:10px;align-items:start}
    .rank{width:26px;height:26px;border-radius:50%;color:#fff;display:grid;place-items:center;font-size:13px;font-weight:700}
    .nb{min-width:0;display:flex;flex-direction:column;gap:4px}
    .nb b{font-weight:600;font-size:14px}
    .share{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
    .share input{width:64px;height:30px;font:inherit;font-size:13px;border:1px solid var(--line);border-radius:6px;padding:0 6px;background:var(--surface);color:var(--ink)}
    .warn{font-size:12px;font-weight:500}
    .tres{font-size:12px;font-weight:600}
    .acts{display:flex;gap:4px}
    .ico{width:34px;height:34px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--ink);display:grid;place-items:center;cursor:pointer;padding:0}
    .ico:hover:not(:disabled){background:var(--panel2)}
    .ico:disabled{opacity:.35;cursor:default}
    .edge{display:flex;flex-direction:column;align-items:center}
    .conds{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:4px;max-width:100%;padding:6px 8px;border:1px dashed #69727b;border-radius:8px;background:var(--surface)}
    .nw{font-size:12px;color:var(--muted);margin-right:2px}
    .cond{height:28px;padding:0 9px;border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--muted);font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap}
    .cond.on{background:var(--ink);border-color:var(--ink);color:var(--on-ink)}
    .arrow{margin-top:-1px}
    .empty{border:2px dashed #e8251a;border-radius:10px;padding:14px;text-align:center;font-size:13px;color:#b3261e;background:var(--surface)}
    .add{display:flex;gap:6px;margin-top:10px}
    .final{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;padding:10px 14px;border:2px solid var(--line);border-radius:10px;background:var(--surface);font-size:14px}
    .result{border:1px solid #0f8a68;background:#e3f4ee;color:#0b3d30;border-radius:8px;padding:10px 14px;font-size:14px}
    .result.bad{border-color:#e8251a;background:#fdecea;color:#7a1a14}
    .foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-top:16px;border-top:1px solid var(--line)}
    .st{font-size:13px}
    .pulse{animation:mr-pulse 1s ease-in-out infinite}
    @keyframes mr-pulse{0%,100%{box-shadow:0 0 0 0 rgba(232,37,26,.45)}50%{box-shadow:0 0 0 6px rgba(232,37,26,0)}}
    @media (prefers-reduced-motion: reduce){.pulse{animation:none}}
    @media (max-width:640px){.lanes{grid-template-columns:minmax(0,1fr)!important}}
  `,
})
export class ModelRouting implements OnInit {
  private api = inject(Api);
  readonly conds = CONDS;
  readonly strategies = STRATEGIES;
  readonly help = HELP;

  readonly loading = signal(true);
  readonly error = signal('');
  readonly routing = signal<Routing | null>(null);
  readonly configs = signal<LlmFull[]>([]);
  /** Working copy of every job's flow; saved flows live in routing(). */
  readonly flows = signal<Record<string, Flow>>({});
  readonly job = signal<Job['key']>('plan');
  readonly dirty = signal(false);
  readonly saved = signal(false);
  readonly saving = signal(false);
  readonly testing = signal(false);
  readonly result = signal<RouteTest | null>(null);
  readonly addPick = signal<Record<number, string>>({});

  readonly jobs = computed(() => this.routing()?.jobs ?? []);
  readonly jobInfo = computed(() => this.jobs().find(j => j.key === this.job()));
  readonly flow = computed(() => this.flows()[this.job()] ?? null);
  private byId = computed(() => new Map(this.configs().map(c => [c.id, c])));

  readonly usage = computed(() => this.configs().map(c => {
    const u = c.usage, limit = u.limit || 0;
    const pct = limit ? Math.min(100, Math.round((u.used / limit) * 100)) : 0;
    const out = !!u.out_until || (limit > 0 && u.used >= limit);
    const near = !out && pct >= 80;
    const reset = resetTime(u.out_until ?? u.reset);
    const per = u.per === 'this month' ? ' this month' : ' today';
    return {
      id: c.id, name: c.name, color: c.color, pct, out,
      tone: out ? 'out' : near ? 'near' : 'ok',
      model: c.display + (u.rpm ? ` · ${u.rpm}/min` : ''),
      state: out ? `Out until ${reset}` : near ? 'Near limit' : 'OK',
      text: limit
        ? `${u.used.toLocaleString()} of ${limit.toLocaleString()}${per} · resets ${resetTime(u.reset)}`
        : `${u.used.toLocaleString()} used${per} · no fixed limit`,
    };
  }));

  readonly problems = computed(() => {
    const f = this.flow();
    if (!f) return '';
    if (f.lanes.some(l => !l.length)) return 'A path has no model, so some jobs will fail.';
    if (f.strategy === 'spread') {
      const sum = f.lanes[0].reduce((a, n) => a + (Number(n.share) || 0), 0);
      if (sum !== 100) return `Shares add up to ${sum}%. They are scaled to 100% when saved.`;
    }
    return (this.routing()?.problems[this.job()] ?? [])[0] ?? '';
  });
  readonly saveText = computed(() => this.problems()
    || (this.saved() ? 'Saved. New jobs use this routing.'
      : this.dirty() ? 'Unsaved changes'
        : this.routing()?.saved ? 'Using your saved routing' : 'Using the default routing: Groq first for every job'));
  readonly saveColor = computed(() => (this.problems() ? '#b3261e' : this.dirty() ? '#7a4800' : 'var(--muted)'));

  readonly canTest = computed(() => this.job() !== 'embed' && !this.dirty() && !!this.flow());
  readonly testTitle = computed(() => this.job() === 'embed' ? 'Search my notes isn’t available yet'
    : this.dirty() ? 'Save your changes first: the test runs the saved routing'
      : 'Sends one tiny request; costs one request per model tried');

  async ngOnInit() {
    try {
      const [r, c] = await Promise.all([this.api.routing(), this.api.llmConfigs()]);
      this.configs.set(c);
      this.apply(r);
    } catch (e) { this.error.set(errorText(e)); } finally { this.loading.set(false); }
  }

  private apply(r: Routing) {
    this.routing.set(r);
    this.flows.set(clone(r.flows));
    this.dirty.set(false);
  }

  clamp(n: number) { return Math.max(1, Math.min(n, 3)); }

  pickJob(key: Job['key']) {
    this.job.set(key);
    this.result.set(null);
    this.addPick.set({});
  }

  private edit(fn: (f: Flow) => void) {
    const all = clone(this.flows());
    const f = all[this.job()];
    if (!f) return;
    fn(f);
    this.flows.set(all);
    this.dirty.set(true);
    this.saved.set(false);
    this.result.set(null);
  }

  /** Rebuild the lanes for the new strategy, keeping every model once. */
  setStrategy(st: Strategy) {
    if (this.flow()?.strategy === st) return;
    const ctx = (n: FlowNode) => this.byId().get(n.config_id)?.ctx ?? 128;
    this.edit(f => {
      const all: FlowNode[] = [];
      for (const lane of f.lanes) for (const n of lane) if (!all.some(a => a.config_id === n.config_id)) all.push(n);
      if (st === 'size') {
        const long = all.filter(n => ctx(n) >= BIG), short = all.filter(n => ctx(n) < BIG);
        f.lanes = [[...long, ...short.slice(-1)].map(clone), (short.length ? short : all).map(clone)];
      } else f.lanes = [all];
      if (st === 'spread') {
        const sh = Math.floor(100 / Math.max(1, all.length));
        f.lanes[0].forEach(n => (n.share = sh));
      }
      f.strategy = st;
    });
  }

  setThreshold(v: Flow['threshold']) { this.edit(f => (f.threshold = v)); }
  setFinal(v: Flow['final']) { this.edit(f => (f.final = v)); }
  setShare(li: number, ni: number, v: number) { this.edit(f => (f.lanes[li][ni].share = Math.max(0, Math.min(100, v || 0)))); }
  toggleCond(li: number, ni: number, c: Cond) { this.edit(f => { const q = f.lanes[li][ni].conds; q[c] = !q[c]; }); }
  removeNode(li: number, ni: number) { this.edit(f => f.lanes[li].splice(ni, 1)); }
  move(li: number, ni: number, d: number) {
    this.edit(f => {
      const L = f.lanes[li], j = ni + d;
      if (j < 0 || j >= L.length) return;
      [L[ni], L[j]] = [L[j], L[ni]];
    });
  }

  pickAdd(li: number, id: string) { this.addPick.update(a => ({ ...a, [li]: id })); }
  add(li: number) {
    const id = this.addPick()[li];
    if (!id) return;
    this.edit(f => f.lanes[li].push(newNode(id)));
    this.addPick.update(a => ({ ...a, [li]: '' }));
  }

  /** Keys not yet in this lane, with the reason a key can't go here. */
  options(li: number) {
    const f = this.flow(), job = this.jobInfo();
    if (!f || !job) return [];
    const used = new Set(f.lanes[li].map(n => n.config_id));
    return this.configs().filter(c => !used.has(c.id)).map(c => {
      const bad = c.kind !== job.kind
        ? (job.kind === 'rerank' ? 'not an embedding or rerank model' : 'rerank only, can’t write text')
        : f.strategy === 'size' && li === 0 && c.ctx < BIG && f.threshold === '100' ? 'context too small' : '';
      return { id: c.id, label: `${c.display} · ${c.name}`, bad };
    });
  }

  view(n: FlowNode, li: number, ni: number) {
    const f = this.flow()!;
    const c = this.byId().get(n.config_id);
    const u = c?.usage;
    const limit = u?.limit ?? 0;
    const pct = u && limit ? Math.min(100, Math.round((u.used / limit) * 100)) : 0;
    const out = !!u?.out_until || (!!u && limit > 0 && u.used >= limit);
    const tooSmall = f.strategy === 'size' && li === 0 && (c?.ctx ?? 0) < BIG;
    const ctx = c ? (c.ctx >= BIG ? `${Math.round(c.ctx / 1000)}M` : `${c.ctx}k`) : '?';
    const warn = !c ? 'This key was deleted. Remove it from the flow.'
      : out ? `Out until ${resetTime(u!.out_until ?? u!.reset)}. Skipped until then.`
        : tooSmall ? `Context ${c.ctx}k may be too small for long inputs.`
          : pct >= 80 ? `Near its limit (${u!.used} of ${limit}).` : '';

    // Test results: the attempts made for this node, if the last test ran through its lane.
    const testing = this.testing();
    const r = this.result();
    const tested = r?.attempts.find(a => a.config_id === n.config_id);
    const inTest = testing || !!tested;
    let test = '', testColor = '#7a4800', border = out ? '#f3b3ae' : 'var(--ink)';
    if (testing && ni === 0 && li === this.testLane(f)) { test = 'Trying…'; testColor = '#b3261e'; border = '#e8251a'; }
    else if (tested) {
      const secs = tested.ms != null ? `${(tested.ms / 1000).toFixed(1)} s` : '';
      if (tested.outcome === 'ok') { test = `Answered in ${secs}`; testColor = '#0b6b51'; border = '#0f8a68'; }
      else if (tested.outcome === 'skipped') { test = 'Skipped: out of requests'; border = '#c3cad0'; }
      else { test = `${this.reason(tested.outcome)}${secs ? ' after ' + secs : ''}${tested.message ? ': ' + tested.message : ''}`; border = '#c3cad0'; }
    }
    return {
      model: c?.display ?? 'Deleted key', color: c?.color ?? '#69727b', pct, out, warn, inTest,
      tone: out ? 'out' : pct >= 80 ? 'near' : 'ok',
      meta: c ? `${c.name} · ${ctx} context${c.speed ? ' · ' + c.speed : ''}` : '',
      now: testing && ni === 0 && li === this.testLane(f), test, testColor, border,
    };
  }

  private testLane(f: Flow) { return f.strategy === 'size' ? 1 : 0; }

  private reason(o: string) {
    return ({ rate: 'Rate limited (429)', daily: 'Daily limit reached', timeout: 'Timed out', error: 'Error', bad: 'Bad output' } as Record<string, string>)[o] ?? o;
  }

  resultText(r: RouteTest) {
    const req = `Used ${r.requests} request${r.requests === 1 ? '' : 's'}.`;
    const skipped = r.attempts.filter(a => a.outcome !== 'ok').length;
    const ok = r.attempts.find(a => a.outcome === 'ok');
    if (r.ok && ok) {
      const before = skipped ? `${skipped} model${skipped === 1 ? '' : 's'} skipped or failed, then ` : '';
      return `Test finished: ${before}${ok.model} answered in ${((ok.ms ?? 0) / 1000).toFixed(1)} s. ${req}`;
    }
    if (!r.attempts.length) return 'Test finished: no model in this flow could be tried. Add a key or check the flow.';
    return `Test finished: every model failed. ${req} If this happens during a job, it will ${this.finalText()}.`;
  }

  private finalText() {
    return ({ pause: 'pause and tell you', retry: 'finish when the first limit resets', stop: 'stop with an error' })[this.flow()?.final ?? 'pause'];
  }

  async test() {
    if (!this.canTest()) return;
    this.testing.set(true);
    this.result.set(null);
    this.error.set('');
    try {
      const r = await this.api.testRouting(this.job());
      this.result.set(r);
      // Usage changed: refresh the meters.
      this.configs.set(await this.api.llmConfigs());
    } catch (e) { this.error.set(errorText(e)); } finally { this.testing.set(false); }
  }

  reset() {
    const d = this.routing()?.defaults[this.job()];
    if (!d) return;
    this.edit(f => Object.assign(f, clone(d)));
  }

  discard() {
    const r = this.routing();
    if (!r) return;
    this.flows.set(clone(r.flows));
    this.dirty.set(false);
    this.result.set(null);
  }

  async save() {
    this.saving.set(true);
    this.error.set('');
    try {
      this.apply(await this.api.saveRouting(this.flows()));
      this.saved.set(true);
    } catch (e) { this.error.set(errorText(e)); } finally { this.saving.set(false); }
  }
}
