import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ymd } from '../../../core/dates';
import { AiReady, AiRunIn, LinkKind } from '../../../core/models';
import { SavingDots } from '../../../shared/loader';
import { AI_STYLES, EXAMPLE, MAX_TEXT, PACES, PLACEHOLDER, checks, hostOf, isVideo, kindOf, linksIn } from './checks';

const SPARK = 'M12 2.5l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2zM19 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z';

/** Step 1 of Create with AI: describe the plan; checks and sources fill in as you type. */
@Component({
  selector: 'app-ai-compose',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, SavingDots],
  template: `
    <div class="pad">
      @if (stopped()) { <div class="note">Stopped. What the agent already read is kept, so the next run skips those sources.</div> }
      <div>
        <h3>Describe the plan you want</h3>
        <p class="sub">Write it the way you'd tell a friend. Paste every course, sheet or playlist link. The agent opens them, works out the topics and drafts all four steps for you to check.</p>
      </div>

      <label class="tl">
        <span class="lh">Your goal, time and sources<span [class.over]="text().length > max * 0.9">{{ text().length.toLocaleString() }} / {{ max.toLocaleString() }}</span></span>
        <textarea class="in ta" rows="11" [maxlength]="max" [placeholder]="placeholder" [ngModel]="text()" (ngModelChange)="text.set($event)"></textarea>
      </label>
      <div class="row-b">
        <button type="button" class="pill-b" (click)="text.set(example)">Use an example</button>
        <button type="button" class="pill-b" (click)="text.set(''); off.set([])">Clear</button>
      </div>

      <section class="box">
        <div class="bh"><b>What the agent found in your text</b><span>Updates as you type</span></div>
        <div class="checks">
          @for (c of found().list; track c.label) {
            <div class="ck">
              <span class="mk" [class]="c.state">{{ c.state === 'ok' ? '✓' : c.state === 'optional' ? '–' : '!' }}</span>
              <span><b>{{ c.label }}</b> <span class="muted-t">{{ c.note }}</span></span>
            </div>
          }
        </div>
      </section>

      <section class="srcs">
        <div class="bh"><b>Sources it will open · {{ onCount() }}{{ links().length > onCount() ? ' of ' + links().length : '' }}</b><span>Untick one to leave it out</span></div>
        @for (l of rows(); track l.url) {
          <label class="src" [class.left]="!l.on">
            <input type="checkbox" [checked]="l.on" (change)="toggle(l.url)">
            <span class="sm">
              <span class="h">{{ l.host }}<span class="p">{{ l.path }}</span></span>
              <span class="n" [class.warn]="l.on && l.level === 'warn'">{{ l.on ? l.note : 'Left out' }}</span>
            </span>
            <span class="kind">{{ l.kind }}</span>
          </label>
        } @empty {
          <p class="none">No links yet. Without sources the agent builds the board from what it knows, and marks every topic so you can check it.</p>
        }
      </section>

      <section class="opts">
        <label class="opt"><input type="checkbox" [ngModel]="openLinks()" (ngModelChange)="openLinks.set($event)"><span><b>Open my links and read them</b><span class="d">If a page needs sign-in, the run pauses at that step and asks you to paste what's on it or skip it.</span></span></label>
        <label class="opt"><input type="checkbox" [ngModel]="webSearch()" (ngModelChange)="webSearch.set($event)"><span><b>Search the web for what's missing</b><span class="d">Course lengths, syllabuses, free alternatives. Every result it uses is listed as a source.</span></span></label>
        @if (hasVideo()) {
          <label class="pace"><b>Time to plan for videos</b>
            <select class="in" [ngModel]="pace()" (ngModelChange)="pace.set($event)">
              @for (p of paces; track p.v) { <option [value]="p.v">{{ p.label }}</option> }
            </select>
            <span class="d">Study time is worked out from each video: its length times this, split by chapter. The agent reads the length, chapters and captions; a video without captions is planned from its title and chapters, and flagged for you to check.</span>
          </label>
        }
      </section>

      <div class="runs">
        <span class="rl">Runs on</span>
        @for (m of ready()?.chain ?? []; track m.config_id; let last = $last) {
          <span class="m"><i [style.background]="m.color"></i>{{ m.name }}@if (!last) {<span class="ar">→</span>}</span>
        }
        <a routerLink="/settings/routing" class="link ch">Change routing</a>
        <span class="est">Uses about {{ estimate() }} requests. You have {{ (ready()?.left_today ?? 0).toLocaleString() }} left today across these models.</span>
      </div>
      <p class="priv">Your text and the pages it reads go to the providers above. Don't paste passwords, keys or anything private.</p>
      @if (error()) { <p class="alert">{{ error() }}</p> }
    </div>
    <div class="foot">
      <span class="rt" [class.bad]="!isReady()">{{ readyText() }}</span>
      <span class="btns">
        <button type="button" class="b" (click)="cancel.emit()">Cancel</button>
        <button type="button" class="b pri" [attr.aria-disabled]="!isReady() || busy()" (click)="go()">
          @if (busy()) { <app-saving-dots /> Starting } @else {
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path [attr.d]="spark"/></svg>Create with AI
          }
        </button>
      </span>
    </div>
  `,
  styles: [AI_STYLES, `
    .note{background:#fff4e0;border:1px solid #d98a00;border-radius:8px;padding:10px 14px;font-size:14px;color:#0e1012}
    .tl{display:grid;gap:6px}
    .lh{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:13px;font-weight:600}
    .lh span{font-weight:400;color:var(--mute);white-space:nowrap}
    .lh span.over{color:var(--red-ink)}
    .ta{height:auto;padding:12px 14px;line-height:1.55;resize:vertical;min-height:250px;white-space:pre-wrap}
    .row-b{display:flex;flex-wrap:wrap;gap:8px;margin-top:-8px}
    .checks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 16px}
    .ck{display:flex;align-items:flex-start;gap:8px;font-size:13px}
    .ck b{font-weight:600}
    .mk{flex:none;width:18px;height:18px;margin-top:1px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:700;border:1px solid}
    .mk.ok{background:var(--ok);color:#fff;border-color:var(--ok)}
    .mk.missing{background:var(--surface);color:var(--red-ink);border-color:var(--red)}
    .mk.optional{background:var(--surface);color:var(--faint);border-color:var(--line)}
    .muted-t{color:var(--mute)}
    .srcs{display:flex;flex-direction:column;gap:8px}
    .src{display:grid;grid-template-columns:20px minmax(0,1fr) auto;gap:10px;align-items:center;border:1px solid var(--line2);border-radius:8px;padding:8px 12px;cursor:pointer;background:var(--surface)}
    .src.left{background:var(--soft)}
    .src input{width:18px;height:18px}
    .sm{min-width:0}
    .h{display:block;font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .p{font-weight:400;color:var(--mute)}
    .n{display:block;font-size:12px;color:var(--mute)}
    .n.warn{color:#9a5b00}
    .kind{font-size:12px;font-weight:600;border-radius:10px;padding:1px 9px;background:var(--panel2);white-space:nowrap}
    .none{margin:0;font-size:13px;color:var(--mute);border:1px dashed var(--line);border-radius:8px;padding:10px 12px}
    .opts{display:flex;flex-direction:column;gap:10px}
    .opt{display:flex;align-items:flex-start;gap:10px;font-size:14px;cursor:pointer}
    .opt input{width:18px;height:18px;margin-top:2px}
    .opt b{font-weight:600}
    .d{display:block;font-size:13px;color:var(--mute)}
    .pace{display:grid;gap:6px;font-size:14px}
    .pace select{padding:0 10px}
    .runs{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;background:var(--panel2);border-radius:8px;padding:10px 14px;font-size:13px}
    .rl{font-weight:600}
    .m{display:inline-flex;align-items:center;gap:6px}
    .m i{width:8px;height:8px;border-radius:2px}
    .ar{color:var(--faint);margin-left:6px}
    .ch{margin-left:auto}
    .est{flex-basis:100%;color:var(--mute)}
    .priv{margin:0;font-size:12px;color:var(--mute)}
    .rt{font-size:13px;color:var(--mute)}
    .rt.bad{color:var(--red-ink)}
    @media(max-width:600px){.checks{grid-template-columns:1fr}}
  `],
})
export class AiCompose {
  readonly ready = input<AiReady | null>(null);
  readonly kinds = input<LinkKind[]>([]);
  readonly stopped = input(false);
  readonly initial = input<Partial<AiRunIn> | null>(null);
  readonly busy = input(false);
  readonly error = input('');
  readonly cancel = output<void>();
  readonly start = output<AiRunIn>();

  readonly max = MAX_TEXT;
  readonly example = EXAMPLE;
  readonly placeholder = PLACEHOLDER;
  readonly paces = PACES;
  readonly spark = SPARK;

  readonly text = signal('');
  readonly off = signal<string[]>([]);
  readonly openLinks = signal(true);
  readonly webSearch = signal(true);
  readonly pace = signal<'1' | '1.5' | '2'>('2');

  readonly links = computed(() => linksIn(this.text()));
  readonly onCount = computed(() => this.links().filter(u => !this.off().includes(u)).length);
  readonly found = computed(() => checks(this.text(), this.links().length));
  readonly isReady = computed(() => this.found().goal && this.found().when);
  readonly hasVideo = computed(() => this.links().some(u => !this.off().includes(u) && isVideo(u)));
  readonly rows = computed(() => this.links().map(url => {
    const k = kindOf(url, this.kinds()), h = hostOf(url);
    return { url, host: h.host, path: h.path.length > 34 ? h.path.slice(0, 33) + '…' : h.path, kind: k.kind, note: k.note, level: k.level, on: !this.off().includes(url) };
  }));
  readonly estimate = computed(() => {
    const n = this.openLinks() ? this.onCount() : 0, s = this.webSearch();
    return `${4 + n * 2 + (s ? 3 : 0)}–${8 + n * 3 + (s ? 4 : 0)}`;
  });
  readonly readyText = computed(() => this.isReady() ? 'Takes about 2 minutes. You can keep it running in the background.'
    : !this.found().goal ? 'Say what you are preparing for to start.' : 'Add dates or a length, like "8 weeks", to start.');

  ngOnInit() {
    const i = this.initial();
    if (i) {
      this.text.set(i.text ?? '');
      this.off.set(i.off_links ?? []);
      this.openLinks.set(i.open_links ?? true);
      this.webSearch.set(i.web_search ?? true);
      this.pace.set(i.pace ?? '2');
    }
  }

  toggle(url: string) { this.off.update(o => o.includes(url) ? o.filter(x => x !== url) : [...o, url]); }

  go() {
    if (!this.isReady() || this.busy()) return;
    this.start.emit({ text: this.text().trim(), off_links: this.off().filter(u => this.links().includes(u)), open_links: this.openLinks(),
      web_search: this.webSearch(), pace: this.pace(), today: ymd() });
  }
}
