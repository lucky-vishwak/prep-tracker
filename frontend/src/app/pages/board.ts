import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { errorText } from '../core/auth.interceptor';
import { fmt, ymd } from '../core/dates';
import { Item } from '../core/models';
import { PlanStore } from '../core/plan-store';

type Filter = 'all' | 'open' | 'late' | string;

@Component({
  selector: 'app-board',
  imports: [FormsModule],
  template: `
  <section class="wrap page">
    <div class="head">
      <div><h1>Plan board</h1><p class="muted">{{ doneCount() }} of {{ items().length }} done</p></div>
      <div class="row">
        @for (f of filters(); track f.key) {
          <button class="chip" [attr.aria-pressed]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }}</button>
        }
      </div>
    </div>

    <form class="add card" (ngSubmit)="add()">
      <input name="title" [(ngModel)]="draft.title" placeholder="New topic, course or task" required>
      <select name="track" [(ngModel)]="draft.track_id" aria-label="Track">
        @for (t of store.plan()?.tracks ?? []; track t.id) { <option [ngValue]="t.id">{{ t.name }}</option> }
      </select>
      <input name="group" [(ngModel)]="draft.group" list="groups" placeholder="Group / phase">
      <input name="due" type="date" [(ngModel)]="draft.due" aria-label="Due date">
      <button class="pri" type="submit" [disabled]="!draft.title.trim()">Add item</button>
      <datalist id="groups">@for (g of groupNames(); track g) { <option [value]="g"></option> }</datalist>
    </form>

    @if (error()) { <p class="alert">{{ error() }}</p> }

    @for (g of groups(); track g.name) {
      <div class="group">
        <h3>{{ g.name }} <span>{{ g.done }}/{{ g.items.length }}</span></h3>
        @for (i of g.items; track i.id) {
          <div class="item" [class.done]="i.done">
            <input type="checkbox" [checked]="i.done" (change)="toggle(i)" aria-label="Done">
            @if (editing() === i.id) {
              <input class="edit" [(ngModel)]="editTitle" (keydown.enter)="saveTitle(i)" (keydown.escape)="editing.set(null)" (blur)="saveTitle(i)" aria-label="Title">
            } @else {
              <span class="t" (dblclick)="startEdit(i)">{{ i.title }}
                <span class="tag" [style.background]="store.trackColor(i.track_id)">{{ store.trackName(i.track_id) }}</span></span>
            }
            <input class="due" type="date" [ngModel]="i.due" (ngModelChange)="setDue(i, $event)" [class.late]="late(i)" aria-label="Due date">
            <span class="acts">
              <button class="ghost" (click)="startEdit(i)" aria-label="Edit title">Edit</button>
              <button class="ghost danger" (click)="remove(i)">{{ confirm() === i.id ? 'Delete?' : '✕' }}</button>
            </span>
          </div>
        }
      </div>
    } @empty { <p class="empty">No items match this filter.</p> }
  </section>
  `,
  styles: `
    .head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
    .head p{margin:6px 0 0}
    .chip{min-height:34px;border-radius:17px;padding:4px 14px}
    .chip[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
    .add{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1.3fr) auto auto;gap:8px;margin-top:20px;background:var(--panel2)}
    .group{margin-top:26px}
    .group h3{display:flex;justify-content:space-between;border-bottom:2px solid var(--ink);padding-bottom:6px}
    .group h3 span{font:500 13px Inter;color:var(--mute)}
    .item{display:grid;grid-template-columns:24px minmax(0,1fr) 150px auto;gap:10px;align-items:center;padding-block:8px;border-bottom:1px solid var(--line)}
    .item>input[type=checkbox]{width:20px;height:20px;min-height:0;accent-color:var(--ink)}
    .item.done .t{text-decoration:line-through;color:var(--mute)}
    .t .tag{margin-left:6px}
    .due{min-height:34px;padding:4px 6px;font-size:13px;color:var(--mute)}
    .due.late{color:var(--red);border-color:var(--red);font-weight:600}
    .acts{display:flex}
    .acts button{min-height:32px;padding:2px 8px;color:var(--mute)}
    .edit{width:100%}
    @media(max-width:760px){
      .add{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.add input[name=title]{grid-column:1/-1}
      .item{grid-template-columns:24px minmax(0,1fr) auto}.due{grid-column:2;grid-row:2;width:150px}.acts{grid-column:3;grid-row:1}
    }
  `,
})
export class BoardPage implements OnInit {
  store = inject(PlanStore);
  private api = inject(ApiService);
  fmt = fmt;
  today = ymd();

  items = signal<Item[]>([]);
  filter = signal<Filter>('all');
  editing = signal<string | null>(null);
  confirm = signal<string | null>(null);
  error = signal('');
  editTitle = '';
  draft = { title: '', track_id: null as string | null, group: '', due: null as string | null };

  filters = computed(() => [
    { key: 'all', label: 'All' }, { key: 'open', label: 'Open' }, { key: 'late', label: 'Overdue' },
    ...(this.store.plan()?.tracks ?? []).map(t => ({ key: t.id, label: t.name })),
  ]);
  doneCount = computed(() => this.items().filter(i => i.done).length);
  groupNames = computed(() => [...new Set(this.items().map(i => i.group).filter(Boolean))]);
  groups = computed(() => {
    const f = this.filter();
    const list = this.items().filter(i =>
      f === 'all' ? true : f === 'open' ? !i.done : f === 'late' ? this.late(i) : i.track_id === f);
    const map = new Map<string, Item[]>();
    for (const i of list) map.set(i.group || 'Other', [...(map.get(i.group || 'Other') ?? []), i]);
    const key = (xs: Item[]) => xs.map(x => x.due ?? '9999').sort()[0];
    return [...map.entries()]
      .map(([name, items]) => ({ name, items: items.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.position - b.position), done: items.filter(i => i.done).length }))
      .sort((a, b) => key(a.items).localeCompare(key(b.items)));
  });

  async ngOnInit() {
    const p = this.store.plan();
    if (!p) return;
    this.draft.track_id = p.tracks[0]?.id ?? null;
    try { this.items.set(await this.api.items(p.id)); } catch (e) { this.error.set(errorText(e)); }
  }

  late(i: Item) { return !i.done && !!i.due && i.due < this.today; }

  private async run(fn: () => Promise<void>) {
    this.error.set('');
    try { await fn(); this.store.refreshSummary(); } catch (e) { this.error.set(errorText(e)); }
  }
  private replace(u: Item) { this.items.set(this.items().map(x => (x.id === u.id ? u : x))); }

  add() {
    const p = this.store.plan()!;
    this.run(async () => {
      const it = await this.api.addItem(p.id, { ...this.draft, title: this.draft.title.trim(), due: this.draft.due || null });
      this.items.set([...this.items(), it]);
      this.draft.title = '';
    });
  }
  toggle(i: Item) { this.run(async () => this.replace(await this.api.updateItem(i.id, { done: !i.done }))); }
  setDue(i: Item, due: string) { this.run(async () => this.replace(await this.api.updateItem(i.id, { due: due || null }))); }
  startEdit(i: Item) { this.editTitle = i.title; this.editing.set(i.id); }
  saveTitle(i: Item) {
    if (this.editing() !== i.id) return;
    this.editing.set(null);
    const t = this.editTitle.trim();
    if (t && t !== i.title) this.run(async () => this.replace(await this.api.updateItem(i.id, { title: t })));
  }
  remove(i: Item) {
    if (this.confirm() !== i.id) { this.confirm.set(i.id); setTimeout(() => this.confirm.set(null), 3000); return; }
    this.run(async () => { await this.api.deleteItem(i.id); this.items.set(this.items().filter(x => x.id !== i.id)); });
  }
}
