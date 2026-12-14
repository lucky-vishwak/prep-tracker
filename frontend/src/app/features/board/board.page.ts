import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmtDay, ymd } from '../../core/dates';
import { Board, BoardNode } from '../../core/models';
import { PlanWizardService } from '../../core/plan-wizard.service';
import { Session } from '../../core/session';
import { SectionLoader } from '../../shared/loader';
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
  imports: [RouterLink, BoardNodeView, SectionLoader],
  template: `
    @if (!session.activePlan()) {
      <main class="wrap page"><h1>Plan board</h1><p class="empty">No active plan. <a class="link" routerLink="/plans">Create or pick one in Plans.</a></p></main>
    } @else {
      <main class="wrap page">
        <div class="head">
          <div>
            <h1>Plan board</h1>
            <p class="lead">{{ summary() }}</p>
          </div>
          <div class="row chips" role="group" aria-label="Filter">
            @for (f of filters(); track f.key) {
              <button type="button" class="chip" [attr.aria-pressed]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }}</button>
            }
          </div>
        </div>
        <p class="help">Tick items off here as you finish them. Open the progress pill to tick sub-items: an item ticks itself once all of them are done, and ticking an item ticks them all. Blue links open each topic's source. Finished topics are revised on your plan's revision days. To add or change items and sub-items, <a href="#" (click)="$event.preventDefault(); edit()">edit the plan</a>.</p>
        @if (error()) { <p class="alert">{{ error() }}</p> }
        @if (!board()) {
          <app-section-loader class="loading" label="Loading the board…" />
        }
        @for (g of groups(); track g.id) {
          <section class="group">
            <div class="gh">
              <h2>{{ g.name }}</h2>
              <span class="muted">{{ g.count }}</span>
            </div>
            @for (n of g.items; track n.id) { <app-board-node class="item" [node]="n" [color]="g.color" [today]="today" (toggle)="toggle($event)" /> }
          </section>
        } @empty {
          @if (board()) { <p class="empty">Nothing matches this filter.</p> }
        }
      </main>
    }
  `,
  styles: `
    .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px}
    .head h1{font-size:40px;line-height:1.05}
    .chips{gap:8px}
    .chip{min-height:38px;padding:0 16px;border-radius:19px}
    .help{margin-top:20px;font-size:14px;color:var(--mute)}
    .help a{color:var(--ink)}
    .loading{margin-top:32px}
    .group{margin-top:32px}
    .gh{display:flex;justify-content:space-between;align-items:baseline;gap:12px;border-bottom:2px solid var(--ink);padding-bottom:8px}
    .gh h2{font-size:19px}
    .gh .muted{white-space:nowrap}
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
    { key: 'all' as Filter, label: 'All' },
    { key: 'open' as Filter, label: 'Open' },
    { key: 'overdue' as Filter, label: 'Overdue' },
    ...(this.board()?.tracks ?? []).map(t => ({ key: `track:${t.id}` as Filter, label: t.name })),
  ]);

  readonly groups = computed(() => {
    const b = this.board();
    if (!b) return [];
    const f = this.filter();
    return b.groups
      .filter(g => !f.startsWith('track:') || g.track_id === f.slice(6))
      .map(g => {
        const done = g.items.filter(n => n.done).length;
        const subsDone = g.items.reduce((a, n) => a + n.subs_done, 0), subsTotal = g.items.reduce((a, n) => a + n.subs_total, 0);
        const count = `${done} / ${g.items.length}` + (subsTotal ? ` · ${subsDone} / ${subsTotal} sub-items` : '');
        return { ...g, count, items: g.items.filter(n => matches(n, f, this.today)) };
      })
      .filter(g => g.items.length);
  });
  readonly totalCount = computed(() => this.board()?.groups.reduce((a, g) => a + g.items.length, 0) ?? 0);
  readonly doneCount = computed(() => this.board()?.groups.reduce((a, g) => a + g.items.filter(n => n.done).length, 0) ?? 0);
  /** "3 of 33 items · 10 of 24 sub-items done · 1 overdue · next due Thu 17 Dec" */
  readonly summary = computed(() => {
    const b = this.board();
    if (!b) return this.session.activePlan()?.name ?? '';
    const tops = b.groups.flatMap(g => g.items);
    const subsDone = tops.reduce((a, n) => a + n.subs_done, 0), subsTotal = tops.reduce((a, n) => a + n.subs_total, 0);
    const open = tops.filter(n => !n.done && n.due);
    const overdue = open.filter(n => n.due! < this.today).length;
    const next = open.filter(n => n.due! >= this.today).map(n => n.due!).sort()[0];
    return `${this.doneCount()} of ${this.totalCount()} items · ${subsDone} of ${subsTotal} sub-items done · ${overdue} overdue` + (next ? ` · next due ${fmtDay(next)}` : '');
  });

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
