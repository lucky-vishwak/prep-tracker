import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAX_DEPTH, WItem, newItem } from './model';

/** Edits a list of board items; each item can open to show its link and its own sub-items. */
@Component({
  selector: 'app-item-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, ItemEditor],
  template: `
    @for (i of items(); track i.key) {
      <div class="it" [class.off]="!i.on">
        <div class="line">
          <input type="checkbox" [(ngModel)]="i.on" [attr.aria-label]="'Include ' + (i.title || 'item')" (ngModelChange)="changed.emit()">
          <button type="button" class="btn ghost icon-btn tog" [attr.aria-expanded]="i.open" [attr.aria-label]="(i.open ? 'Collapse ' : 'Expand ') + (i.title || 'item')" (click)="i.open = !i.open">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" [style.transform]="i.open ? 'rotate(90deg)' : ''" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
          </button>
          <input class="in title" [(ngModel)]="i.title" [placeholder]="depth() ? 'Sub-item' : 'Topic'" [disabled]="!i.on" aria-label="Title" (ngModelChange)="changed.emit()">
          <input class="in due" type="date" [(ngModel)]="i.due" [disabled]="!i.on" aria-label="Due date" (ngModelChange)="changed.emit()">
          @if (i.subs.length) { <span class="pill">{{ i.subs.length }}</span> }
          <button type="button" class="btn ghost icon-btn rm" [attr.aria-label]="'Remove ' + (i.title || 'item')" (click)="remove(i)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        @if (i.open) {
          <div class="more">
            <input class="in" type="url" [(ngModel)]="i.src" placeholder="Source link, https://…" aria-label="Source link" [disabled]="!i.on" (ngModelChange)="changed.emit()">
            @if (i.subs.length) { <app-item-editor [items]="i.subs" [depth]="depth() + 1" (changed)="changed.emit()" /> }
            @if (depth() < max) { <button type="button" class="btn ghost sm add" [disabled]="!i.on" (click)="addSub(i)">+ Add sub-item</button> }
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host{display:grid;gap:2px}
    .it.off .title{text-decoration:line-through}
    .line{display:flex;align-items:center;gap:6px}
    .tog,.rm{width:30px;height:30px;flex:none}
    .tog svg{transition:transform .15s}
    .title{flex:1 1 auto;height:36px}
    .due{width:150px;flex:none;height:36px;font-size:13px}
    .rm{color:var(--mute)}
    .more{display:grid;gap:6px;margin:4px 0 8px 36px;padding-left:12px;border-left:2px solid var(--line2)}
    .more>.in{height:34px;font-size:13px}
    .add{justify-self:start;padding:0 6px}
    @media(max-width:600px){.due{width:118px}}
  `,
})
export class ItemEditor {
  readonly items = input.required<WItem[]>();
  readonly depth = input(0);
  readonly changed = output<void>();
  readonly max = MAX_DEPTH;

  addSub(i: WItem) {
    i.subs.push({ ...newItem(), due: i.due });
    i.open = true;
    this.changed.emit();
  }

  remove(i: WItem) {
    const list = this.items();
    list.splice(list.indexOf(i), 1);
    this.changed.emit();
  }
}
