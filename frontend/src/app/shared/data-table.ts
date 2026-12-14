import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { SkeletonRows } from './loader';

export type Cell =
  | { kind: 'text'; text: string; sub?: string; strong?: boolean }
  | { kind: 'badge'; text: string; color: string }
  | { kind: 'mono'; text: string }
  | { kind: 'status'; text: string; tone: 'ok' | 'warn' | 'bad' | 'muted' | 'busy'; title?: string };

export interface Row<T = unknown> { id: string; label: string; cells: Cell[]; data: T; }
export interface Column { label: string; }

/** Standard table: title, search, create button, rows with edit/delete, empty state and paging. */
@Component({
  selector: 'app-data-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SkeletonRows],
  template: `
    <section class="t">
      <div class="head">
        <div>
          <h2>{{ title() }}</h2>
          @if (description()) { <p class="muted">{{ description() }}</p> }
        </div>
        <div class="row">
          <label class="search">
            <span class="sr">Search</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
            <input class="in" [placeholder]="searchPlaceholder()" [value]="query()" (input)="setQuery($any($event.target).value)">
          </label>
          <button type="button" class="btn pri" (click)="create.emit()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            {{ createLabel() }}
          </button>
        </div>
      </div>
      @if (loading()) {
        <div class="ld"><app-skeleton-rows [label]="'Loading ' + title()" /></div>
      } @else if (pageRows().length) {
        <div class="scroll">
          <table>
            <thead><tr>
              @for (c of columns(); track c.label) { <th scope="col">{{ c.label }}</th> }
              <th scope="col" class="r">Actions</th>
            </tr></thead>
            <tbody>
              @for (r of pageRows(); track r.id) {
                <tr>
                  @for (c of r.cells; track $index) {
                    <td>
                      @switch (c.kind) {
                        @case ('badge') { <span class="tag" [style.background]="c.color">{{ c.text }}</span> }
                        @case ('mono') { <span class="mono">{{ c.text }}</span> }
                        @case ('status') { <span class="st" [class]="'st ' + c.tone" [attr.title]="c.title || null">{{ c.text }}</span> }
                        @default { <div [class.strong]="c.strong">{{ c.text }}</div>@if (c.sub) { <div class="muted">{{ c.sub }}</div> } }
                      }
                    </td>
                  }
                  <td class="r nowrap">
                    @if (extraAction()) { <button type="button" class="btn ghost sm" (click)="extra.emit(r.data)" [attr.aria-label]="extraAction() + ' ' + r.label">{{ extraAction() }}</button> }
                    <button type="button" class="btn ghost sm" (click)="edit.emit(r.data)" [attr.aria-label]="'Edit ' + r.label">Edit</button>
                    <button type="button" class="btn ghost sm del" (click)="askDelete(r)" [attr.aria-label]="'Delete ' + r.label">{{ confirming() === r.id ? 'Delete?' : 'Delete' }}</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <div class="none">
          <h3>{{ query() ? 'No matches' : emptyTitle() }}</h3>
          <p class="muted">{{ query() ? 'Try a different search.' : emptyText() }}</p>
        </div>
      }
      <div class="foot">
        <span class="muted">{{ footer() }}</span>
        <span class="row">
          <button type="button" class="btn sm" [disabled]="page() === 0" (click)="page.set(page() - 1)">Previous</button>
          <button type="button" class="btn sm" [disabled]="page() >= pages() - 1" (click)="page.set(page() + 1)">Next</button>
        </span>
      </div>
    </section>
  `,
  styles: `
    .t{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface)}
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px 20px;padding:18px 20px;border-bottom:1px solid var(--line)}
    h2{font-size:20px}
    .head p{margin-top:2px}
    .search{position:relative;display:block}
    .search svg{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--mute)}
    .search .in{width:220px;padding-left:36px;font-size:14px}
    .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
    .scroll{overflow-x:auto}
    .st{display:inline-block;font-size:12px;font-weight:600;border-radius:10px;padding:2px 10px;white-space:nowrap;background:var(--panel2);color:var(--mute)}
    .st.ok{background:#e3f4ee;color:#0b6b51}
    .st.warn{background:#fff4e0;color:#7a4800}
    .st.bad{background:var(--red-bg);color:var(--red-ink)}
    .st.busy{color:var(--ink)}
    table{width:100%;min-width:780px;border-collapse:collapse;font-size:14px}
    th{background:var(--panel2);text-align:left;padding:11px 16px;font-size:12px;font-weight:600;color:var(--mute);border-bottom:1px solid var(--line);white-space:nowrap}
    td{padding:12px 16px;border-bottom:1px solid var(--line2);vertical-align:middle}
    tr:hover td{background:var(--soft)}
    .r{text-align:right}.nowrap{white-space:nowrap}
    .strong{font-weight:600}
    .mono{font-family:ui-monospace,Menlo,monospace;font-size:13px;color:var(--mute);white-space:nowrap}
    .del{color:var(--red-ink)}
    .ld{padding:14px 20px}
    .none{padding:40px 20px;text-align:center}
    .none p{margin-top:4px}
    .foot{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:12px 20px;background:var(--soft)}
  `,
})
export class DataTable<T> {
  readonly title = input.required<string>();
  readonly description = input('');
  readonly columns = input.required<Column[]>();
  readonly rows = input.required<Row<T>[]>();
  readonly createLabel = input('Create');
  readonly searchPlaceholder = input('Search');
  readonly emptyTitle = input('Nothing here yet');
  readonly emptyText = input('Use the button above to add the first one.');
  readonly pageSize = input(10);
  readonly loading = input(false);

  readonly create = output<void>();
  readonly edit = output<T>();
  /** An extra per-row action before Edit, e.g. "Test". */
  readonly extraAction = input('');
  readonly extra = output<T>();
  readonly remove = output<T>();

  readonly query = signal('');
  readonly page = signal(0);
  readonly confirming = signal<string | null>(null);

  private filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.rows().filter(r => r.cells.some(c => c.text.toLowerCase().includes(q))) : this.rows();
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  readonly pageRows = computed(() => {
    const p = Math.min(this.page(), this.pages() - 1);
    return this.filtered().slice(p * this.pageSize(), (p + 1) * this.pageSize());
  });
  readonly footer = computed(() => {
    const n = this.filtered().length;
    if (!n) return 'No rows';
    const p = Math.min(this.page(), this.pages() - 1);
    return `Showing ${p * this.pageSize() + 1}–${Math.min(n, (p + 1) * this.pageSize())} of ${n}`;
  });

  setQuery(q: string) { this.query.set(q); this.page.set(0); }

  askDelete(r: Row<T>) {
    if (this.confirming() === r.id) { this.confirming.set(null); this.remove.emit(r.data); return; }
    this.confirming.set(r.id);
    setTimeout(() => this.confirming.update(c => (c === r.id ? null : c)), 3000);
  }
}
