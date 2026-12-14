import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AiRun, AiStep } from '../../../core/models';
import { SavingDots } from '../../../shared/loader';
import { AI_STYLES, clock, hostOf } from './checks';

const HEADS: Record<string, string> = {
  read: 'Reading your description', search: 'Searching for missing details', board: 'Drafting tracks and the board',
  rev: 'Working out revision', fit: 'Checking it fits',
};

/** Step 2 of Create with AI: each step with the model, the page or video it opened and what it is thinking. */
@Component({
  selector: 'app-ai-trace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SavingDots],
  template: `
    <div class="head" role="status" aria-live="polite">
      <div class="minis" aria-hidden="true">@for (i of minis; track i) { <span class="mini" [class.hot]="i === 4" [style.animation-delay]="i * 0.2 + 's'"></span> }</div>
      <div class="hl">
        <div class="ht">{{ headline() }}</div>
        <div class="hs">Step {{ stepNow() }} of {{ steps().length }} · {{ elapsed() }} · {{ run().requests }} request{{ run().requests === 1 ? '' : 's' }} so far</div>
      </div>
      <button type="button" class="hb" (click)="background.emit()">Run in background</button>
      <button type="button" class="hb w" [disabled]="stopping()" (click)="stopping.set(true); stop.emit()">@if (stopping()) { <app-saving-dots /> } Stop</button>
      <div class="prog"><div [style.width.%]="progress()"></div></div>
    </div>

    <ol class="rail">
      @for (t of run().trace; track t.id; let last = $last) {
        <li>
          <div class="col">
            <span class="dot" [class]="dotClass(t)">
              @if (t.state === 'running') { <span class="run"></span> } @else { {{ mark(t) }} }
            </span>
            <span class="line" [class.done]="isDone(t)" [class.end]="last"></span>
          </div>
          <div class="body" [class.wait]="t.state === 'waiting'">
            <div class="tt">
              <b>{{ t.title }}</b>
              @if (t.model && t.state !== 'waiting') { <span class="mc"><i [style.background]="t.color || '#69727b'"></i>{{ t.model }}</span> }
              <span class="took">{{ t.state === 'running' ? 'working…' : t.state === 'ask' ? 'waiting for you' : isDone(t) && t.took ? t.took + ' s' : '' }}</span>
            </div>

            @if (t.kind === 'route') {
              <div class="route"><span>{{ t.result }}</span><a href="/settings/routing" class="link" (click)="$event.preventDefault(); routing.emit()">Routing</a></div>
            }

            @if (t.kind === 'source' && !t.video && t.page_title && (t.state === 'running' || (isDone(t) && open().has(t.id)))) {
              <div class="browser">
                <div class="bar">
                  <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
                  <span class="url"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#0f8a68" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>{{ bare(t.url) }}</span>
                </div>
                <div class="page">
                  @if (t.state === 'running') { <div class="scan" aria-hidden="true"></div> }
                  <b>{{ t.page_title }}</b>
                  @for (o of t.outline ?? []; track $index) { <div class="ol"><span>{{ o }}</span><span class="ln" [style.animation-delay]="$index * 0.35 + 's'"></span></div> }
                </div>
              </div>
            }

            @if (t.video && (t.state === 'running' || (isDone(t) && open().has(t.id)))) {
              <div class="browser">
                <div class="vh">
                  <div class="thumb" aria-hidden="true"><span><svg width="12" height="12" viewBox="0 0 24 24" fill="#0e1012"><path d="M7 4l13 8-13 8z"/></svg></span><em>{{ t.vid_len }}</em></div>
                  <div class="vm"><b>{{ t.page_title }}</b><span class="mono">{{ bare(t.url) }}</span><span>{{ t.vid_meta }}</span></div>
                </div>
                <div class="chap">
                  @if (t.state === 'running') { <div class="scan" aria-hidden="true"></div> }
                  <div class="cr th"><span>At</span><span>Chapter, from the captions</span><span>Study time</span></div>
                  @for (c of t.chapters ?? []; track $index) {
                    <div class="cr"><span class="mono at">{{ c.at }}</span><span class="ct">{{ c.title }} <span class="mute">· {{ c.len }}</span></span><span class="st">{{ c.study }}</span></div>
                  }
                </div>
              </div>
            }

            @if (t.state === 'ask' && t.ask; as a) {
              <div class="ask" role="group" [attr.aria-label]="a.title">
                <div class="ah">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e8251a" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
                  <div><b>{{ a.title }}</b><p>{{ a.why }} The run waits here.</p></div>
                </div>
                <div class="ab">
                  <a [href]="a.url" target="_blank" rel="noopener" class="b pri sm2">Open {{ a.host }}</a>
                  <button type="button" class="b out sm2" (click)="pasting.set(t.id)">Paste it instead</button>
                  <button type="button" class="b sm2" [disabled]="answering()" (click)="answering.set(true); answer.emit({ step: t.id, action: 'skip', text: '' })">Skip this source</button>
                </div>
                @if (pasting() === t.id) {
                  <label class="pl">Paste the names, one per line
                    <textarea class="in" [(ngModel)]="pasteText" placeholder="Two sum&#10;Valid parentheses&#10;Merge intervals"></textarea>
                  </label>
                  <button type="button" class="b pri sm2 st" [disabled]="!pasteText.trim() || answering()" (click)="answering.set(true); answer.emit({ step: t.id, action: 'paste', text: pasteText })">
                    @if (answering()) { <app-saving-dots /> } Use this and continue
                  </button>
                }
                <p class="fine">The agent can't sign in for you, and never sees your password. Open the page yourself, copy what you need, and paste it here.</p>
              </div>
            }

            @if (t.kind !== 'route' && t.thought && (t.state === 'running' || (isDone(t) && open().has(t.id)))) {
              <p class="thought" [class.caret]="t.state === 'running'">{{ t.thought }}</p>
            }
            @if (isDone(t) && t.kind !== 'route' && t.result) { <p class="res" [class]="t.state">{{ t.result }}</p> }
            @if (isDone(t) && t.chips?.length) { <div class="chips">@for (c of t.chips; track $index) { <span>{{ c }}</span> }</div> }
            @if (isDone(t) && t.kind !== 'route' && (t.thought || t.page_title)) {
              <button type="button" class="tog" [attr.aria-expanded]="open().has(t.id)" (click)="toggle(t.id)">
                {{ open().has(t.id) ? 'Hide what it did' : t.video ? 'Show the video and what it thought' : t.page_title ? 'Show the page and what it thought' : 'Show what it thought' }}
              </button>
            }
          </div>
        </li>
      }
    </ol>
  `,
  styles: [AI_STYLES, `
    .head{position:sticky;top:0;z-index:2;background:#0e1012;color:#fff;padding:14px 28px;display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px}
    .minis{display:grid;grid-template-columns:repeat(3,9px);gap:3px}
    .mini{width:9px;height:9px;border-radius:2px;background:#c3cad0;animation:glow 1.8s ease-in-out infinite both}
    .mini.hot{background:#e8251a;animation:none}
    @keyframes glow{0%,100%{background:#c3cad0}40%{background:#ffffff}}
    .hl{flex:1;min-width:200px}
    .ht{font:600 17px var(--display)}
    .hs{font-size:13px;color:#b3bac0}
    .hb{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px;border:1px solid #4e5862;border-radius:7px;background:transparent;color:#fff;font-size:14px;cursor:pointer}
    .hb.w{border:0;background:#fff;color:#0e1012;font-weight:600}
    .prog{flex-basis:100%;height:3px;background:#2a2f34;border-radius:2px;overflow:hidden}
    .prog div{height:100%;background:#e8251a;transition:width .6s}
    .rail{list-style:none;margin:0;padding:20px 28px 28px;display:flex;flex-direction:column}
    .rail li{display:grid;grid-template-columns:24px minmax(0,1fr);gap:14px}
    .col{display:flex;flex-direction:column;align-items:center}
    .dot{flex:none;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;background:var(--surface);color:var(--faint);border:1px solid var(--line)}
    .dot.ok{background:var(--ok);border-color:var(--ok);color:#fff}
    .dot.warn{background:#d98a00;border-color:#d98a00;color:#fff}
    .dot.fail{background:var(--red);border-color:var(--red);color:#fff}
    .dot.running,.dot.ask{border-color:var(--red)}
    .run{width:12px;height:12px;border-radius:3px;background:#e8251a;animation:beat 1.1s ease-in-out infinite}
    @keyframes beat{0%,100%{transform:scale(1) rotate(0);box-shadow:0 0 0 0 rgba(232,37,26,.55)}45%{transform:scale(1.2) rotate(45deg);box-shadow:0 0 0 7px rgba(232,37,26,0)}}
    .line{flex:1;width:2px;min-height:14px;background:var(--line2)}
    .line.done{background:var(--ok)}
    .line.end{background:transparent}
    .body{padding-bottom:18px;min-width:0}
    .body.wait{opacity:.45}
    .tt{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}
    .tt b{font-weight:600;font-size:15px}
    .mc{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--mute)}
    .mc i{width:7px;height:7px;border-radius:2px}
    .took{margin-left:auto;font-size:12px;color:var(--faint);white-space:nowrap}
    .route{margin-top:6px;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;background:#fff4e0;border:1px solid #d98a00;border-radius:8px;padding:8px 12px;font-size:13px;color:#0e1012}
    .route .link{color:#1a5fd1}
    .browser{margin-top:10px;border:1px solid var(--line);border-radius:10px;overflow:hidden;box-shadow:0 6px 18px rgba(14,16,18,.08);background:var(--surface)}
    .bar{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--panel2);border-bottom:1px solid var(--line)}
    .dots{display:flex;gap:5px}
    .dots i{width:9px;height:9px;border-radius:50%;background:var(--line)}
    .url{flex:1;min-width:0;display:flex;align-items:center;gap:6px;height:26px;padding:0 10px;background:var(--surface);border-radius:13px;font:12px 'JetBrains Mono',ui-monospace,monospace;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .page{position:relative;padding:14px 16px;display:grid;gap:8px}
    .page b{font:600 15px var(--display)}
    .ol{display:grid;grid-template-columns:minmax(0,1fr) 90px;gap:12px;align-items:center;font-size:13px}
    .ol span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ln{height:9px;border-radius:3px;background:var(--cell);animation:read 3.2s ease-in-out infinite both}
    @keyframes read{0%,100%{background:var(--cell)}35%,60%{background:#ffd9d6}}
    .scan{position:absolute;left:0;right:0;height:2px;background:#e8251a;opacity:.7;animation:scan 2.4s cubic-bezier(.65,0,.35,1) infinite}
    @keyframes scan{0%{top:8%}100%{top:92%}}
    .vh{display:grid;grid-template-columns:132px minmax(0,1fr);gap:12px;align-items:center;padding:10px 12px;background:var(--panel2);border-bottom:1px solid var(--line)}
    .thumb{position:relative;aspect-ratio:16/9;border-radius:6px;background:#0e1012;display:grid;place-items:center}
    .thumb span{width:30px;height:30px;border-radius:50%;background:#fff;display:grid;place-items:center}
    .thumb em{position:absolute;right:5px;bottom:5px;font:normal 11px 'JetBrains Mono',ui-monospace,monospace;color:#fff;background:rgba(14,16,18,.8);border-radius:3px;padding:0 4px}
    .vm{min-width:0;display:grid;gap:2px;font-size:12px;color:var(--mute)}
    .vm b{font:600 14px/1.3 var(--display);color:var(--ink)}
    .mono{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .chap{position:relative;padding:10px 14px 12px;display:grid;gap:4px}
    .cr{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:10px;align-items:baseline;font-size:13px}
    .cr.th{font-size:11px;font-weight:600;color:var(--mute)}
    .at{font-size:12px;color:var(--link)}
    .ct{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .mute{color:var(--faint)}
    .st{font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
    .ask{margin-top:10px;border:2px solid var(--ink);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:12px;background:var(--surface)}
    .ah{display:flex;align-items:flex-start;gap:10px}
    .ah svg{flex:none;margin-top:2px}
    .ah b{font-size:15px}
    .ah p{margin:2px 0 0;font-size:13px;color:var(--mute)}
    .ab{display:flex;flex-wrap:wrap;gap:8px}
    .sm2{height:40px;font-size:14px;padding:0 14px}
    .pl{display:grid;gap:6px;font-size:13px;font-weight:600}
    .pl textarea{height:auto;min-height:96px;padding:10px 12px;resize:vertical;font-weight:400}
    .st{align-self:flex-start}
    .fine{margin:0;font-size:12px;color:var(--mute)}
    .thought{margin:8px 0 0;font-size:14px;color:var(--ink);background:var(--soft);border-left:3px solid var(--line);padding:8px 12px;border-radius:0 6px 6px 0}
    .caret::after{content:"";display:inline-block;width:7px;height:15px;margin-left:3px;vertical-align:-2px;background:var(--ink);animation:blink 1s steps(2) infinite}
    @keyframes blink{50%{opacity:0}}
    .res{margin:4px 0 0;font-size:14px}
    .res.fail{color:var(--red-ink)}
    .res.warn{color:#7a4800}
    .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
    .chips span{font-size:12px;border:1px solid var(--line);border-radius:12px;padding:2px 10px}
    .tog{margin-top:4px;padding:0;min-height:30px;border:0;background:transparent;font-size:13px;color:var(--link);cursor:pointer}
    @media(prefers-reduced-motion:reduce){.mini,.run,.ln,.scan,.caret::after{animation:none!important}}
    @media(max-width:640px){.head,.rail{padding-left:18px;padding-right:18px}}
  `],
})
export class AiTrace implements OnDestroy {
  readonly run = input.required<AiRun>();
  readonly background = output<void>();
  readonly stop = output<void>();
  readonly routing = output<void>();
  readonly answer = output<{ step: string; action: 'paste' | 'skip'; text: string }>();

  readonly minis = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  readonly open = signal(new Set<string>());
  readonly pasting = signal('');
  readonly stopping = signal(false);
  readonly answering = signal(false);
  pasteText = '';
  private now = signal(Date.now());
  private tick = setInterval(() => this.now.set(Date.now()), 1000);

  readonly steps = computed(() => this.run().trace.filter(t => t.kind !== 'route'));
  readonly current = computed(() => this.run().trace.find(t => t.state === 'running' || t.state === 'ask'));
  readonly stepNow = computed(() => {
    const s = this.steps(), cur = this.current();
    const i = cur ? s.indexOf(cur) : s.filter(t => this.isDone(t)).length - 1;
    return Math.max(1, i + 1);
  });
  readonly progress = computed(() => Math.round((this.stepNow() - 0.5) / Math.max(1, this.steps().length) * 100));
  readonly elapsed = computed(() => clock((this.now() - Date.parse(this.run().created_at)) / 1000));
  readonly headline = computed(() => {
    const t = this.current();
    if (!t) return 'Working';
    if (t.state === 'ask') return `Waiting for you: ${hostOf(t.url ?? '').host} needs sign-in`;
    if (t.kind === 'source') return `${t.video ? 'Reading the video on' : 'Reading'} ${hostOf(t.url ?? '').host}`;
    return t.title.startsWith('Redo') ? 'Making your change' : HEADS[t.kind] ?? 'Working';
  });

  ngOnDestroy() { clearInterval(this.tick); }

  constructor() {
    // Once the run moves past a question, its buttons are free again.
    effect(() => {
      const waiting = this.current()?.state === 'ask';
      untracked(() => { if (!waiting) { this.answering.set(false); this.pasting.set(''); } });
    });
  }

  isDone(t: AiStep) { return t.state === 'ok' || t.state === 'warn' || t.state === 'fail'; }
  mark(t: AiStep) { return t.state === 'fail' ? '×' : t.state === 'warn' ? '!' : t.state === 'ok' ? '✓' : String(this.steps().indexOf(t) + 1 || ''); }
  dotClass(t: AiStep) { return 'dot ' + t.state; }
  bare(u?: string) { return (u ?? '').replace(/^https?:\/\//, ''); }
  toggle(id: string) { this.open.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }
}
