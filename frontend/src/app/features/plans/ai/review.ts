import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { fmt } from '../../../core/dates';
import { AiAttention, AiRun, AiResult, ItemDraft } from '../../../core/models';
import { SavingDots } from '../../../shared/loader';
import { AI_STYLES, fmtElapsed, fmtMinutes } from './checks';

/** Step 3 of Create with AI: what it made, what to check, what it assumed and every source. */
@Component({
  selector: 'app-ai-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SavingDots],
  template: `
    @let r = result();
    @let d = r.draft;
    <div class="pad">
      <div class="done">
        <span class="ok-dot">✓</span>
        <div><h3>Your plan is drafted</h3>
          <p class="sub">Built from your description{{ r.sources.length ? ' and ' + r.sources.length + ' source' + (r.sources.length === 1 ? '' : 's') : '' }} in {{ elapsed() }}, using {{ run().requests }} request{{ run().requests === 1 ? '' : 's' }}. Nothing is saved until you create it.</p></div>
      </div>

      <section class="card">
        <div class="top">
          <div><b class="pn">{{ d.name }}</b><div class="dl">{{ dateLine() }}</div></div>
          <div class="tiles">
            <div><b>{{ r.stats.days }}</b><span>Days</span></div>
            <div><b>{{ r.stats.topics }}</b><span>Topics</span></div>
            <div><b>{{ r.stats.subs }}</b><span>Sub-items</span></div>
            <div><b>{{ r.stats.revision_days }}</b><span>Revision days</span></div>
          </div>
          <div class="tracks">
            @for (t of tracks(); track t.name) {
              <div class="tr"><span class="tn"><i [style.background]="t.color"></i>{{ t.name }}</span><span class="tb"><span [style.width.%]="t.pct" [style.background]="t.color"></span></span><span class="tnote">{{ t.note }}</span></div>
            }
          </div>
        </div>
        <div class="groups">
          @for (g of groups(); track $index) {
            <div class="gr"><span class="gn"><i [style.background]="g.color"></i><span>{{ g.name }}</span></span><span class="gc">{{ g.n }}</span></div>
          }
        </div>
      </section>

      @if (r.attention.length) {
        <section class="att">
          <b>Check these before you create it · {{ r.attention.length }}</b>
          @for (a of r.attention; track $index) {
            <div class="ar" [class]="a.level">
              <span class="ad"></span><span class="at">{{ a.text }}</span>
              <button type="button" class="b sm" [disabled]="busy() === a.url" (click)="act(a)">@if (busy() === a.url) { <app-saving-dots /> } {{ a.action }}</button>
            </div>
          }
        </section>
      }

      @if (r.assumptions.length) {
        <details>
          <summary>What it assumed · {{ r.assumptions.length }}</summary>
          <ul class="as">@for (a of r.assumptions; track $index) { <li>{{ a }}</li> }</ul>
        </details>
      }

      @if (r.sources.length) {
        <details>
          <summary>Sources it used · {{ r.sources.length }}</summary>
          <div class="srcs">
            @for (s of r.sources; track s.url) {
              <div class="sr"><span><a [href]="s.url" target="_blank" rel="noopener" class="link">{{ s.host }}</a> <span class="mu">{{ s.used }}</span></span><span class="ss" [class]="s.level">{{ s.status }}</span></div>
            }
          </div>
        </details>
      }

      <label class="ref">
        <span>Ask for a change</span>
        <span class="rr">
          <input class="in" [(ngModel)]="ask" placeholder="e.g. Lighter weekends, and move graphs before trees" (keydown.enter)="send()">
          <button type="button" class="b out" [disabled]="!ask.trim() || refining()" (click)="send()">@if (refining()) { <app-saving-dots /> } Redo</button>
        </span>
        <span class="mu sm-t">Only the parts you ask about are redone. Sources aren't read again.</span>
      </label>
      @if (error()) { <p class="alert">{{ error() }}</p> }
    </div>
    <div class="foot">
      <button type="button" class="b" (click)="restart.emit()">Start over</button>
      <span class="btns">
        <button type="button" class="b out" (click)="review.emit(0)">Review in the 4 steps</button>
        <button type="button" class="b pri" [disabled]="creating()" (click)="create.emit()">@if (creating()) { <app-saving-dots /> Creating } @else { Create plan }</button>
      </span>
    </div>
  `,
  styles: [AI_STYLES, `
    .pad{gap:20px}
    .done{display:flex;align-items:flex-start;gap:12px}
    .ok-dot{flex:none;width:32px;height:32px;border-radius:50%;background:var(--ok);color:#fff;display:grid;place-items:center;font-weight:700}
    .card{border:1px solid var(--ink);border-radius:12px;overflow:hidden}
    .top{padding:16px 18px;display:flex;flex-direction:column;gap:12px}
    .pn{font:600 19px var(--display)}
    .dl{font-size:13px;color:var(--mute)}
    .tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
    .tiles div{background:var(--panel2);border-radius:8px;padding:10px 12px}
    .tiles b{display:block;font:600 20px var(--display)}
    .tiles span{font-size:12px;color:var(--mute)}
    .tracks{display:flex;flex-direction:column;gap:6px}
    .tr{display:grid;grid-template-columns:90px minmax(0,1fr) 140px;gap:10px;align-items:center;font-size:13px}
    .tn{display:flex;align-items:center;gap:7px;font-weight:600;min-width:0}
    .tn i{flex:none;width:9px;height:9px;border-radius:2px}
    .tb{height:8px;border-radius:4px;background:var(--cell);overflow:hidden}
    .tb span{display:block;height:100%}
    .tnote{color:var(--mute);text-align:right}
    .groups{border-top:1px solid var(--line);padding:12px 18px;background:var(--soft);display:flex;flex-direction:column;gap:6px}
    .gr{display:flex;justify-content:space-between;gap:10px;font-size:13px}
    .gn{display:flex;align-items:center;gap:7px;min-width:0}
    .gn i{flex:none;width:7px;height:7px;border-radius:2px}
    .gn span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .gc{color:var(--mute);white-space:nowrap}
    .att{display:flex;flex-direction:column;gap:8px}
    .att>b{font-size:14px}
    .ar{display:grid;grid-template-columns:8px minmax(0,1fr) auto;gap:12px;align-items:center;border:1px solid #f0cf91;background:#fff4e0;border-radius:8px;padding:10px 12px;color:#0e1012}
    .ar.fail{border-color:#f3b3ae;background:#fdecea}
    .ad{width:8px;height:8px;border-radius:2px;background:#d98a00}
    .ar.fail .ad{background:#e8251a}
    .at{font-size:14px;min-width:0}
    .ar .b{color:#0e1012;background:#fff;border-color:#c3cad0}
    .as{margin:0 0 14px;padding-left:20px;display:grid;gap:6px;font-size:14px}
    .srcs{margin:0 0 14px;display:grid;gap:8px}
    .sr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;font-size:13px}
    .mu{color:var(--mute)}
    .ss{font-weight:600;white-space:nowrap;color:var(--ok)}
    .ss.warn{color:#9a5b00}
    .ss.fail{color:var(--red-ink)}
    .ss.searched{color:var(--link)}
    .ref{display:grid;gap:6px}
    .ref>span:first-child{font-size:13px;font-weight:600}
    .rr{display:flex;gap:8px}
    .rr .in{flex:1;padding:0 12px}
    .sm-t{font-size:12px}
    @media(max-width:600px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.tr{grid-template-columns:80px minmax(0,1fr)}.tnote{grid-column:1/-1;text-align:left}}
  `],
})
export class AiReview {
  readonly run = input.required<AiRun>();
  readonly refining = input(false);
  readonly creating = input(false);
  readonly error = input('');
  readonly restart = output<void>();
  readonly review = output<number>();
  readonly create = output<void>();
  readonly refine = output<string>();
  readonly remove = output<string>();
  readonly busy = signal<string | undefined>(undefined);
  ask = '';

  readonly result = computed(() => this.run().result as AiResult);
  readonly elapsed = computed(() => fmtElapsed(this.result().elapsed ?? 0));
  readonly dateLine = computed(() => {
    const d = this.result().draft;
    const days = d.custom_days.map(c => ` · ${c.label || 'custom days'} ${fmt(c.start)} – ${fmt(c.end)} at ${fmtMinutes(c.minutes)}`).join('');
    return `${fmt(d.start, true)} – ${fmt(d.end, true)} · ${fmtMinutes(d.weekday_minutes)} weekdays, ${fmtMinutes(d.weekend_minutes)} weekends${days}`;
  });
  readonly tracks = computed(() => {
    const d = this.result().draft;
    const total = d.tracks.reduce((a, t) => a + t.target_hours, 0) || 1;
    const days = d.revision_weekdays.map(i => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]).join(', ');
    return d.tracks.map((t, i) => {
      const topics = d.groups.filter(g => g.track_index === i).reduce((a, g) => a + g.items.length, 0);
      const note = t.name === 'Revision' ? `${t.target_hours} h${days ? ' · ' + days : ''}` : `${t.target_hours} h · ${topics} topic${topics === 1 ? '' : 's'}`;
      return { name: t.name, color: t.color, pct: Math.round(t.target_hours / total * 100), note };
    });
  });
  readonly groups = computed(() => {
    const d = this.result().draft;
    const subs = (items: ItemDraft[]): number => items.reduce((a, i) => a + i.subs.length + subs(i.subs), 0);
    return d.groups.map(g => {
      const n = subs(g.items);
      return { name: g.name, color: g.track_index !== null ? d.tracks[g.track_index]?.color ?? '#69727b' : '#69727b',
        n: `${g.items.length} topic${g.items.length === 1 ? '' : 's'}${n ? ` · ${n} sub-item${n === 1 ? '' : 's'}` : ''}` };
    });
  });

  act(a: AiAttention) {
    if (a.do === 'remove' && a.url) { this.busy.set(a.url); this.remove.emit(a.url); return; }
    this.review.emit(a.do === 'step1' ? 0 : a.do === 'step2' ? 1 : 2);
  }

  send() {
    const t = this.ask.trim();
    if (!t || this.refining()) return;
    this.refine.emit(t);
    this.ask = '';
  }
}
