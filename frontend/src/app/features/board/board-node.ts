import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { fmt, host } from '../../core/dates';
import { BoardNode } from '../../core/models';

/** A sub-item and its own sub-items, up to three levels. */
@Component({
  selector: 'app-board-sub',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BoardSub],
  template: `
    @let n = node();
    <label class="bs" [class.done]="n.done">
      <input type="checkbox" [checked]="n.done" (change)="toggle.emit({ id: n.id, done: !n.done })">
      <span class="t"><span class="tt">{{ n.title }}</span>@if (n.ai) { <span class="ai" title="Made by Create with AI. Edit it in the plan to drop this tag.">AI</span> }
        @if (n.src) { <a class="src" [href]="n.src" target="_blank" rel="noopener" [attr.aria-label]="'Open source for ' + n.title">{{ host(n.src) }} <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a> }
      </span>
      @if (n.subs_total) { <span class="cnt">{{ n.subs_done }}/{{ n.subs_total }}</span> }
    </label>
    @if (n.children.length && level() < 3) {
      <div class="nest">
        @for (c of n.children; track c.id) { <app-board-sub [node]="c" [level]="level() + 1" (toggle)="toggle.emit($event)" /> }
      </div>
    }
  `,
  styles: `
    :host{display:block}
    .bs{display:flex;align-items:center;gap:10px;min-height:40px;font-size:14px;cursor:pointer}
    .bs input{width:18px;height:18px}
    .t{flex:1;min-width:0}
    .ai{display:inline-block;margin-left:8px;font-size:10px;font-weight:700;letter-spacing:.04em;line-height:16px;padding:0 6px;border-radius:8px;border:1px solid var(--line);color:var(--mute);vertical-align:2px}
    .done{color:var(--faint)}
    .done .tt{text-decoration:line-through}
    .cnt{font-size:12px;color:var(--mute)}
    .src{display:inline-flex;align-items:center;gap:4px;margin-left:6px;font-size:12px;color:var(--link);text-decoration:none;white-space:nowrap}
    .nest{margin-left:8px;padding-left:14px;border-left:2px solid var(--line2)}
  `,
})
export class BoardSub {
  readonly node = input.required<BoardNode>();
  readonly level = input(1);
  readonly toggle = output<{ id: string; done: boolean }>();
  readonly host = host;
}

/** A board topic: tick, title, source link, a progress chip that opens its sub-items, and the due date. */
@Component({
  selector: 'app-board-node',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BoardSub],
  template: `
    @let n = node();
    <div class="r">
      <input type="checkbox" [checked]="n.done" [attr.aria-label]="'Mark ' + n.title + ' done'" (change)="toggle.emit({ id: n.id, done: !n.done })">
      <span class="t"><span [class.done]="n.done">{{ n.title }}</span>@if (n.ai) { <span class="ai" title="Made by Create with AI. Edit it in the plan to drop this tag.">AI</span> }
        @if (n.src) { <a class="src" [href]="n.src" target="_blank" rel="noopener" [attr.aria-label]="'Open source for ' + n.title">{{ host(n.src) }} <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a> }
      </span>
      <span class="meta">
        @if (n.subs_total) {
          <button type="button" class="chip-p" [class.on]="open()" [attr.aria-expanded]="open()" (click)="open.set(!open())"
            [attr.aria-label]="n.subs_done + ' of ' + n.subs_total + ' sub-items done. ' + (open() ? 'Hide' : 'Show') + ' sub-items'">
            <span class="mini"><span [style.width.%]="n.subs_done / n.subs_total * 100" [style.background]="color()"></span></span>{{ n.subs_done }}/{{ n.subs_total }}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" [style.transform]="open() ? 'rotate(180deg)' : ''"><path d="M6 9l6 6 6-6"/></svg>
          </button>
        }
        @if (n.due) { <span class="due" [class.late]="!n.done && n.due < today()">{{ fmt(n.due) }}</span> }
      </span>
    </div>
    @if (open() && n.children.length) {
      <div class="subs">
        @for (c of n.children; track c.id) { <app-board-sub [node]="c" [level]="1" (toggle)="toggle.emit($event)" /> }
      </div>
    }
  `,
  styles: `
    :host{display:block}
    .ai{display:inline-block;margin-left:8px;font-size:10px;font-weight:700;letter-spacing:.04em;line-height:16px;padding:0 6px;border-radius:8px;border:1px solid var(--line);color:var(--mute);vertical-align:2px}
    .r{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 0}
    .done{color:var(--faint);text-decoration:line-through}
    .meta{display:flex;align-items:center;gap:12px}
    .chip-p{display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;border:1px solid var(--line);border-radius:17px;background:var(--surface);font-size:13px;cursor:pointer;white-space:nowrap;font-variant-numeric:tabular-nums}
    .chip-p:hover,.chip-p.on{background:var(--panel2)}
    .chip-p svg{transition:transform .15s}
    .mini{width:36px;height:6px;border-radius:3px;background:var(--cell);overflow:hidden}
    .mini span{display:block;height:100%}
    .due{font-size:13px;color:var(--mute);white-space:nowrap;font-variant-numeric:tabular-nums}
    .due.late{color:var(--red-ink);font-weight:600}
    .subs{margin:0 0 12px 34px;padding-left:14px;border-left:2px solid var(--line)}
    :host ::ng-deep .src{display:inline-flex;align-items:center;gap:4px;margin-left:6px;font-size:13px;color:var(--link);text-decoration:none;white-space:nowrap}
    :host ::ng-deep .src:hover{text-decoration:underline}
  `,
})
export class BoardNodeView {
  readonly node = input.required<BoardNode>();
  readonly today = input.required<string>();
  readonly color = input('var(--ink)');
  readonly toggle = output<{ id: string; done: boolean }>();
  readonly open = signal(false);
  readonly host = host;
  readonly fmt = fmt;
}
