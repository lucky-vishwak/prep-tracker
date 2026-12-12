import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { fmtDay, host } from '../../core/dates';
import { BoardNode } from '../../core/models';

/** One topic and, recursively, its sub-items (up to three levels). */
@Component({
  selector: 'app-board-node',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BoardNodeView],
  template: `
    @let n = node();
    <div class="n" [class.top]="depth() === 0" [class.done]="n.done">
      <label class="tick">
        <input type="checkbox" [checked]="n.done" (change)="toggle.emit({ id: n.id, done: !n.done })">
        <span class="title">{{ n.title }}</span>
      </label>
      <span class="meta">
        @if (n.src) { <a class="link src" [href]="n.src" target="_blank" rel="noopener">{{ host(n.src) }}</a> }
        @if (n.due) { <span class="pill" [class.late]="!n.done && n.due < today()">{{ fmtDay(n.due) }}</span> }
        @if (n.subs_total) { <span class="pill prog" [class.full]="n.subs_done === n.subs_total">{{ n.subs_done }}/{{ n.subs_total }}</span> }
      </span>
    </div>
    @if (n.children.length) {
      <div class="kids">
        @for (c of n.children; track c.id) { <app-board-node [node]="c" [depth]="depth() + 1" [today]="today()" (toggle)="toggle.emit($event)" /> }
      </div>
    }
  `,
  styles: `
    :host{display:block}
    .n{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;padding:8px 0}
    .n.top{padding:12px 0}
    .top .title{font-weight:600}
    .tick{display:flex;align-items:center;gap:10px;cursor:pointer;flex:1 1 260px}
    .done .title{color:var(--mute);text-decoration:line-through}
    .meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:13px}
    .src{white-space:nowrap}
    .pill.late{background:var(--red-bg);color:var(--red-ink);font-weight:600}
    .pill.prog{font-variant-numeric:tabular-nums}
    .pill.full{background:var(--ok-bg);color:var(--ok)}
    .kids{margin-left:10px;padding-left:20px;border-left:2px solid var(--line2)}
  `,
})
export class BoardNodeView {
  readonly node = input.required<BoardNode>();
  readonly depth = input(0);
  readonly today = input.required<string>();
  readonly toggle = output<{ id: string; done: boolean }>();
  readonly host = host;
  readonly fmtDay = fmtDay;
}
