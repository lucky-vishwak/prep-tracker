import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAX_DEPTH, WItem, newItem } from './model';

const host = (url: string) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; } };
const LINK = 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1';

/** Sub-items of one board item, nested up to MAX_DEPTH levels. */
@Component({
  selector: 'app-sub-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SubList],
  template: `
    @for (s of items(); track s.key) {
      <div>
        <div class="sub" [class.off]="!s.on">
          <input type="checkbox" class="cb" [(ngModel)]="s.on" [attr.aria-label]="'Include ' + (s.title || 'sub-item')" (ngModelChange)="changed.emit()">
          <span class="t">
            <input class="ti" [(ngModel)]="s.title" placeholder="Sub-item" aria-label="Sub-item title" (ngModelChange)="s.ai = false; changed.emit()">
            @if (s.src) { <a [href]="s.src" target="_blank" rel="noopener">{{ host(s.src) }}</a> }
          </span>
          <button type="button" class="chip-s" [attr.aria-expanded]="!!s.srcOpen" [attr.aria-label]="'Source link for ' + (s.title || 'sub-item')" (click)="s.srcOpen = !s.srcOpen">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path [attr.d]="link"/></svg>{{ s.src ? 'Source' : 'Add source' }}
          </button>
          @if (depth() < max) {
            <button type="button" class="chip-s" [attr.aria-expanded]="!!s.addOpen" (click)="s.addOpen = !s.addOpen">+ Sub-item</button>
          }
        </div>
        @if (s.srcOpen) {
          <div class="addrow">
            <input class="in" type="url" [(ngModel)]="s.src" placeholder="https://… problem or article link" [attr.aria-label]="'Source link for ' + (s.title || 'sub-item')" (ngModelChange)="changed.emit()">
            <button type="button" class="addbtn" (click)="s.srcOpen = false">Done</button>
          </div>
        }
        @if (s.subs.length || s.addOpen) {
          <div class="nest">
            <app-sub-list [items]="s.subs" [depth]="depth() + 1" [due]="due()" (changed)="changed.emit()" />
            @if (s.addOpen) {
              <div class="addrow">
                <input class="in" [(ngModel)]="s.draft" [placeholder]="depth() + 1 >= max ? 'New sub-item (last level)' : 'New sub-item'" [attr.aria-label]="'New sub-item under ' + (s.title || 'sub-item')" (keydown.enter)="add(s)">
                <button type="button" class="addbtn" (click)="add(s)">Add</button>
              </div>
            }
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host{display:flex;flex-direction:column;gap:2px}
    .sub{display:flex;align-items:center;gap:8px;min-height:36px}
    .cb{width:18px;height:18px}
    .t{flex:1;min-width:0;display:flex;align-items:center;gap:10px;font-size:14px}
    .ti{flex:1;min-width:0;border:0;background:none;padding:4px 0;font-size:14px;border-radius:4px}
    .ti:hover{background:var(--panel2)}
    .off .ti{color:var(--faint);text-decoration:line-through}
    a{font-size:12px;color:var(--link);text-decoration:none;white-space:nowrap}
    .chip-s{flex:none;display:flex;align-items:center;gap:5px;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:16px;background:var(--surface);font-size:12px;cursor:pointer;white-space:nowrap}
    .chip-s:hover{background:var(--panel2)}
    .nest{margin-left:8px;padding-left:14px;border-left:2px solid var(--line2);display:flex;flex-direction:column;gap:2px}
    .addrow{display:flex;gap:8px;margin:4px 0 6px}
    .addrow .in{flex:1;height:36px;font-size:14px}
    .addbtn{height:36px;padding:0 12px;border:1px solid var(--ink);border-radius:7px;background:var(--surface);font-size:13px;font-weight:600;cursor:pointer}
  `,
})
export class SubList {
  readonly items = input.required<WItem[]>();
  readonly depth = input(1);
  /** Due date new sub-items inherit from their top-level item. */
  readonly due = input('');
  readonly changed = output<void>();
  readonly max = MAX_DEPTH;
  readonly link = LINK;
  readonly host = host;

  add(s: WItem) {
    const t = (s.draft ?? '').trim();
    if (!t) return;
    s.subs.push(newItem(t, this.due()));
    s.draft = '';
    this.changed.emit();
  }
}

/** Top-level board items of one group: each row has its source, sub-items and due date. */
@Component({
  selector: 'app-item-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SubList],
  template: `
    @for (i of items(); track i.key) {
      <div class="it" [class.off]="!i.on">
        <div class="row">
          <input type="checkbox" [(ngModel)]="i.on" [attr.aria-label]="'Include ' + (i.title || 'item')" (ngModelChange)="changed.emit()">
          <span class="t">
            <input class="ti" [(ngModel)]="i.title" placeholder="Topic" aria-label="Item title" (ngModelChange)="i.ai = false; changed.emit()">
            @if (i.src) { <a [href]="i.src" target="_blank" rel="noopener">{{ host(i.src) }}</a> }
          </span>
          <button type="button" class="chip-s" [attr.aria-expanded]="!!i.srcOpen" [attr.aria-label]="'Source link for ' + (i.title || 'item')" (click)="i.srcOpen = !i.srcOpen">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path [attr.d]="link"/></svg>{{ i.src ? 'Source' : 'Add source' }}
          </button>
          <button type="button" class="chip-s subs" [class.has]="i.subs.length" [attr.aria-expanded]="i.open" (click)="i.open = !i.open">
            {{ i.subs.length ? onCount(i) + '/' + i.subs.length + ' sub-items' : 'Add sub-items' }}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" [style.transform]="i.open ? 'rotate(180deg)' : ''"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <input class="in due" type="date" [(ngModel)]="i.due" [attr.aria-label]="'Due date for ' + (i.title || 'item')" (ngModelChange)="changed.emit()">
        </div>
        @if (i.srcOpen) {
          <div class="addrow src">
            <input class="in" type="url" [(ngModel)]="i.src" placeholder="https://… course, sheet or problem page" [attr.aria-label]="'Source link for ' + (i.title || 'item')" (ngModelChange)="changed.emit()">
            <button type="button" class="addbtn" (click)="i.srcOpen = false">Done</button>
          </div>
        }
        @if (i.open) {
          <div class="subs-box">
            <app-sub-list [items]="i.subs" [due]="i.due" (changed)="changed.emit()" />
            <div class="addrow last">
              <input class="in" [(ngModel)]="i.draft" [placeholder]="i.subs.length ? 'New sub-item' : 'First sub-item, e.g. a problem or chapter'" [attr.aria-label]="'New sub-item for ' + (i.title || 'item')" (keydown.enter)="addSub(i)">
              <button type="button" class="addbtn" (click)="addSub(i)">Add</button>
            </div>
          </div>
        }
      </div>
    }
  `,
  styles: `
    .it{border-top:1px solid var(--line2)}
    .row{display:grid;grid-template-columns:20px minmax(0,1fr) auto auto 150px;gap:10px;align-items:center;padding:8px 14px}
    .t{min-width:0;display:flex;flex-direction:column}
    .ti{border:0;background:none;padding:4px 0;font-size:15px;border-radius:4px;min-width:0}
    .ti:hover{background:var(--panel2)}
    .off .ti{color:var(--faint);text-decoration:line-through}
    a{font-size:12px;color:var(--link);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .chip-s{flex:none;display:flex;align-items:center;gap:5px;height:34px;padding:0 10px;border:1px solid var(--line);border-radius:17px;background:var(--surface);font-size:12px;cursor:pointer;white-space:nowrap}
    .chip-s:hover{background:var(--panel2)}
    .subs{gap:6px;font-size:13px}
    .subs.has{background:var(--panel2)}
    .due{height:36px;font-size:13px;padding:0 8px}
    .addrow{display:flex;gap:8px}
    .addrow .in{flex:1;height:36px;font-size:14px}
    .addrow.src{margin:0 14px 10px 46px}
    .addrow.last{margin-top:6px}
    .addrow.last .in,.addrow.last .addbtn{height:38px}
    .addbtn{height:36px;padding:0 14px;border:1px solid var(--ink);border-radius:7px;background:var(--surface);font-size:14px;font-weight:600;cursor:pointer}
    .subs-box{margin:0 14px 10px 46px;padding:6px 0 6px 14px;border-left:2px solid var(--line)}
    @media(max-width:700px){
      .row{grid-template-columns:20px minmax(0,1fr) auto;row-gap:6px}
      .row .due{grid-column:2/-1}
      .addrow.src,.subs-box{margin-left:20px}
    }
  `,
})
export class ItemEditor {
  readonly items = input.required<WItem[]>();
  readonly changed = output<void>();
  readonly link = LINK;
  readonly host = host;

  onCount(i: WItem) { return i.subs.filter(s => s.on).length; }

  addSub(i: WItem) {
    const t = (i.draft ?? '').trim();
    if (!t) return;
    i.subs.push(newItem(t, i.due));
    i.draft = '';
    this.changed.emit();
  }
}
