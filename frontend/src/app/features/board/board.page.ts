import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { ymd } from '../../core/dates';
import { Board, BoardNode } from '../../core/models';
import { PlanWizardService } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { BoardNodeView } from './board-node';

type Filter = 'all' | 'open' | 'overdue' | `track:${string}`;

/** Set a node's done state the way the server does: down to every child, then recompute parents. */
function apply(nodes: BoardNode[], id: string, done: boolean, inside = false): BoardNode[] {
  return nodes.map(n => {
    const hit = inside || n.id === id;
    const children = apply(n.children, id, done, hit);
    const leaves = children.length ? children.every(c => c.done) : hit ? done : n.done;
    const counts = children.reduce((a, c) => [a[0] + c.subs_done + +c.done, a[1] + c.subs_total + 1], [0, 0]);
    return { ...n, children, done: leaves, subs_done: counts[0], subs_total: counts[1] };
  });
}

function matches(n: BoardNode, f: Filter, today: string): boolean {
  if (f === 'open') return !n.done;
  if (f === 'overdue') return !n.done && !!n.due && n.due < today;
  return true;
}

@Component({
  selector: 'app-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BoardNodeView],
  template: `
    @if (!session.activePlan()) {
      <div class="wrap page"><h1>Plan board</h1><p class="empty">No active plan. <a class="link" routerLink="/plans">Create or pick one in Plans.</a></p></div>
    } @else {
      <section class="band">
        <div class="wrap head">
          <div>
            <h1>Plan board</h1>
            <p class="lead">{{ session.activePlan()!.name }} · {{ doneCount() }} of {{ totalCount() }} topics done. Tick a topic to finish all of its sub-items; it ticks itself when every sub-item is done.</p>
          </div>
          <button type="button" class="btn out" (click)="edit()">Edit topics in Plans</button>
        </div>
      </section>
      <div class="wrap page">
        <div class="row chips" role="group" aria-label="Filter">
          @for (f of filters(); track f.key) {
            <button type="button" class="chip" [attr.aria-pressed]="filter() === f.key" (click)="filter.set(f.key)">
              @if (f.color) { <i class="dot" [style.background]="f.color"></i> }{{ f.label }}
            </button>
          }
        </div>
        @if (error()) { <p class="alert">{{ error() }}</p> }
        @for (g of groups(); track g.id) {
          <section class="group">
            <div class="between gh">
              <h2 class="row"><i class="dot" [style.background]="g.color"></i>{{ g.name }}</h2>
              <span class="muted">{{ g.track }} · {{ g.done }} of {{ g.total }} done</span>
            </div>
            @for (n of g.items; track n.id) { <app-board-node class="item" [node]="n" [today]="today" (toggle)="toggle($event)" /> }
          </section>
        } @empty {
          <p class="empty">{{ board() ? 'Nothing matches this filter.' : 'Loading…' }}</p>
        }
      </div>
    }
  `,
  styles: `
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px;padding-block:28px}
    .chips{margin-bottom:20px}
    .chip{display:inline-flex;align-items:center;gap:7px}
    .group{margin-bottom:28px}
    .gh{border-bottom:2px solid var(--ink);padding-bottom:8px}
    .gh h2{gap:10px}
    .item{border-bottom:1px solid var(--line2)}
  `,
})
export class BoardPage {
  private api = inject(Api);
  private wizard = inject(PlanWizardService);
  readonly session = inject(Session);
  readonly board = signal<Board | null>(null);
  readonly filter = signal<Filter>('all');
  readonly error = signal('');
  readonly today = ymd();

  readonly filters = computed(() => [
    { key: 'all' as Filter, label: 'All', color: '' },
    { key: 'open' as Filter, label: 'Open', color: '' },
    { key: 'overdue' as Filter, label: 'Overdue', color: '' },
    ...(this.board()?.tracks ?? []).map(t => ({ key: `track:${t.id}` as Filter, label: t.name, color: t.color })),
  ]);

  readonly groups = computed(() => {
    const b = this.board();
    if (!b) return [];
    const f = this.filter();
    return b.groups
      .filter(g => !f.startsWith('track:') || g.track_id === f.slice(6))
      .map(g => ({ ...g, done: g.items.filter(n => n.done).length, total: g.items.length, items: g.items.filter(n => matches(n, f, this.today)) }))
      .filter(g => g.items.length);
  });
  readonly totalCount = computed(() => this.board()?.groups.reduce((a, g) => a + g.items.length, 0) ?? 0);
  readonly doneCount = computed(() => this.board()?.groups.reduce((a, g) => a + g.items.filter(n => n.done).length, 0) ?? 0);

  constructor() {
    effect(() => {
      const p = this.session.activePlan();
      if (p) this.load(p.id);
    });
  }

  private async load(id: string) {
    try { this.board.set(await this.api.board(id)); } catch (e) { this.error.set(errorText(e)); }
  }

  async toggle({ id, done }: { id: string; done: boolean }) {
    const before = this.board();
    if (!before) return;
    this.board.set({ ...before, groups: before.groups.map(g => ({ ...g, items: apply(g.items, id, done) })) });
    try {
      await this.api.setItemDone(id, done);
      this.error.set('');
      this.session.refreshBadge();
    } catch (e) {
      this.board.set(before);
      this.error.set(errorText(e));
    }
  }

  edit() { this.wizard.open({ mode: 'edit', planId: this.session.activePlan()!.id }); }
}
