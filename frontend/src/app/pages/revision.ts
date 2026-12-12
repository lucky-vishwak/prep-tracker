import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { errorText } from '../core/auth.interceptor';
import { daysBetween, fmt, ymd } from '../core/dates';
import { Card } from '../core/models';
import { PlanStore } from '../core/plan-store';

@Component({
  selector: 'app-revision',
  imports: [FormsModule],
  template: `
  <section class="wrap page">
    <h1>Morning revision</h1>
    <p class="muted lead">Recall each one from memory before you reveal the note. "Got it" moves it to the next gap
      ({{ gaps() }} days); "Forgot" brings it back tomorrow.</p>

    <div class="stats">
      <div><b>{{ due().length }}</b><span>Due today</span></div>
      <div><b>{{ later().length }}</b><span>Scheduled</span></div>
      <div><b>{{ mastered().length }}</b><span>Mastered</span></div>
    </div>

    @if (error()) { <p class="alert">{{ error() }}</p> }

    <div class="grid2 mt">
      <div>
        <h2>Due now</h2>
        @for (c of due(); track c.id) {
          <article class="flash card">
            <div class="ft">
              <span class="tag" [style.background]="store.trackColor(c.track_id)">{{ store.trackName(c.track_id) }}</span>
              <span class="muted">Review {{ c.step + 1 }}@if (c.next_review! < today) { · {{ lateBy(c) }} day(s) late }</span>
            </div>
            <h3>{{ c.title }}</h3>
            @if (shown().has(c.id)) { <p class="note">{{ c.note || 'No note saved.' }}</p> }
            <div class="row">
              @if (!shown().has(c.id)) { <button (click)="show(c.id)">Show note</button> }
              <button class="pri" (click)="review(c, 'got')">Got it</button>
              <button (click)="review(c, 'forgot')">Forgot</button>
            </div>
          </article>
        } @empty { <p class="empty">Nothing due. Add what you learned today so it comes back on schedule.</p> }
      </div>

      <div>
        <h2>Add to the queue</h2>
        <form class="card add" (ngSubmit)="add()">
          <label>Problem or concept<input name="title" [(ngModel)]="draft.title" required placeholder="e.g. Longest substring without repeats"></label>
          <label>Track
            <select name="track" [(ngModel)]="draft.track_id">
              @for (t of store.plan()?.tracks ?? []; track t.id) { <option [ngValue]="t.id">{{ t.name }}</option> }
            </select></label>
          <label>Pattern / key idea<textarea name="note" [(ngModel)]="draft.note" placeholder="Sliding window + last-seen map; shrink left when a repeat is inside the window"></textarea></label>
          <button class="pri" type="submit" [disabled]="!draft.title.trim()">Add card</button>
        </form>

        <h2 class="mt">Coming up</h2>
        @for (c of later(); track c.id) {
          <div class="li">
            <span>{{ c.title }} <span class="tag" [style.background]="store.trackColor(c.track_id)">{{ store.trackName(c.track_id) }}</span></span>
            <span class="muted">{{ fmt(c.next_review) }}</span>
            <button class="ghost danger" (click)="remove(c)">{{ confirm() === c.id ? 'Delete?' : '✕' }}</button>
          </div>
        } @empty { <p class="empty">No upcoming reviews.</p> }
      </div>
    </div>
  </section>
  `,
  styles: `
    .lead{font-size:15px;max-width:70ch}
    .stats{display:flex;gap:36px;margin-top:18px}
    .stats b{display:block;font:600 34px/1 var(--display)}
    .stats span{color:var(--mute);font-size:13px}
    .mt{margin-top:24px}
    .flash{margin-top:12px;display:grid;gap:10px;border-left:4px solid var(--ink)}
    .ft{display:flex;justify-content:space-between;gap:8px}
    .flash h3{font-size:20px}
    .note{margin:0;background:var(--panel2);padding:10px 12px;border-radius:6px;white-space:pre-wrap}
    .add{display:grid;gap:12px;margin-top:12px}
    .li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:10px;align-items:center;padding-block:6px;border-bottom:1px solid var(--line)}
    .li button{min-height:32px;padding:2px 8px}
  `,
})
export class RevisionPage implements OnInit {
  store = inject(PlanStore);
  private api = inject(ApiService);
  fmt = fmt;
  today = ymd();

  cards = signal<Card[]>([]);
  shown = signal(new Set<string>());
  confirm = signal<string | null>(null);
  error = signal('');
  draft = { title: '', track_id: null as string | null, note: '' };

  due = computed(() => this.cards().filter(c => c.next_review && c.next_review <= this.today));
  later = computed(() => this.cards().filter(c => c.next_review && c.next_review > this.today)
    .sort((a, b) => a.next_review!.localeCompare(b.next_review!)));
  mastered = computed(() => this.cards().filter(c => !c.next_review));
  gaps = computed(() => (this.store.plan()?.gaps ?? []).join(', '));

  async ngOnInit() {
    const p = this.store.plan();
    if (!p) return;
    this.draft.track_id = p.tracks[0]?.id ?? null;
    try { this.cards.set(await this.api.cards(p.id)); } catch (e) { this.error.set(errorText(e)); }
  }

  lateBy(c: Card) { return daysBetween(c.next_review!, this.today); }
  show(id: string) { this.shown.set(new Set([...this.shown(), id])); }

  private async run(fn: () => Promise<void>) {
    this.error.set('');
    try { await fn(); this.store.refreshSummary(); } catch (e) { this.error.set(errorText(e)); }
  }

  review(c: Card, result: 'got' | 'forgot') {
    this.run(async () => {
      const u = await this.api.review(c.id, result);
      this.cards.set(this.cards().map(x => (x.id === u.id ? u : x)));
    });
  }

  add() {
    const p = this.store.plan()!;
    this.run(async () => {
      const c = await this.api.addCard(p.id, { ...this.draft, title: this.draft.title.trim() });
      this.cards.set([...this.cards(), c]);
      this.draft.title = '';
      this.draft.note = '';
    });
  }

  remove(c: Card) {
    if (this.confirm() !== c.id) { this.confirm.set(c.id); setTimeout(() => this.confirm.set(null), 3000); return; }
    this.run(async () => { await this.api.deleteCard(c.id); this.cards.set(this.cards().filter(x => x.id !== c.id)); });
  }
}
