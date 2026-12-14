import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { hm } from '../../core/dates';
import { Track } from '../../core/models';
import { SavingDots, SkeletonRows } from '../../shared/loader';

/** "Log a day": minutes per track with ±15 steppers and a note, for any day of the plan up to today. */
@Component({
  selector: 'app-day-log',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SavingDots, SkeletonRows],
  template: `
    <h2>Log a day</h2>
    <div class="row pick">
      <label class="day">Day <input class="in" type="date" [min]="start()" [max]="today()" [ngModel]="day()" (ngModelChange)="$event && dayChange.emit($event)"></label>
      <span class="muted">Target {{ hm(target()) }}</span>
    </div>
    @if (loading()) {
      <app-skeleton-rows label="Loading the day" [rows]="tracks().length || 3" />
    } @else {
      @for (t of tracks(); track t.id) {
        <div class="r">
          <span class="name"><i class="dot" [style.background]="t.color"></i>{{ t.name }}</span>
          <span class="step">
            <button type="button" class="sb" aria-label="15 minutes less" (click)="bump(t.id, -15)">−</button>
            <input type="number" min="0" max="1440" step="5" [attr.aria-label]="t.name + ' minutes'"
              [ngModel]="minutes()[t.id] || 0" (ngModelChange)="set(t.id, $event)">
            <button type="button" class="sb" aria-label="15 minutes more" (click)="bump(t.id, 15)">+</button>
          </span>
        </div>
      }
    }
    <label class="note">What did you cover?
      <textarea class="in" [(ngModel)]="note" (ngModelChange)="savedAt.set('')"></textarea></label>
    @if (error()) { <p class="alert">{{ error() }}</p> }
    <div class="row act">
      <button type="button" class="btn pri" [disabled]="busy() || loading()" (click)="save()">
        @if (busy()) { <app-saving-dots /> Saving } @else { Save day }
      </button>
      @if (savedAt()) { <span class="muted">Last saved {{ savedAt() }}</span> }
    </div>
  `,
  styles: `
    :host{display:block}
    .pick{gap:12px;margin-top:14px}
    .day{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--mute)}
    .day .in{width:auto;color:var(--ink)}
    app-skeleton-rows{margin-top:8px}
    .r{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--line2)}
    .name{display:flex;align-items:center;gap:8px}
    .step{display:flex;gap:6px}
    .sb{width:44px;height:44px;border:1px solid var(--line);border-radius:7px;background:var(--panel2);font-size:18px;cursor:pointer}
    .step input{width:80px;height:44px;text-align:center;font-size:16px;border:1px solid var(--line);border-radius:7px;background:var(--surface);font-variant-numeric:tabular-nums}
    .note{display:grid;gap:6px;margin-top:14px;font-size:13px;color:var(--mute)}
    .note textarea{color:var(--ink)}
    .act{gap:12px;margin-top:14px}
    .act .btn{padding:0 22px}
    .alert{margin-top:14px}
  `,
})
export class DayLogCard {
  private api = inject(Api);
  readonly planId = input.required<string>();
  readonly day = input.required<string>();
  readonly start = input('');
  readonly today = input('');
  readonly tracks = input.required<Track[]>();
  readonly changed = output<void>();
  readonly dayChange = output<string>();

  readonly minutes = signal<Record<string, number>>({});
  readonly target = signal(0);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly savedAt = signal('');
  readonly error = signal('');
  note = '';
  readonly hm = hm;

  constructor() {
    effect(async () => {
      const [id, day] = [this.planId(), this.day()];
      this.savedAt.set('');
      this.loading.set(true);
      try {
        const log = await this.api.log(id, day);
        this.minutes.set(log.minutes);
        this.note = log.note;
        this.target.set(log.target);
        this.error.set('');
      } catch (e) { this.error.set(errorText(e)); } finally { this.loading.set(false); }
    });
  }

  set(id: string, v: number) { this.minutes.update(m => ({ ...m, [id]: Math.max(0, Math.min(1440, Math.round(+v || 0))) })); this.savedAt.set(''); }
  bump(id: string, d: number) { this.set(id, (this.minutes()[id] || 0) + d); }

  async save() {
    this.busy.set(true);
    this.error.set('');
    try {
      const log = await this.api.saveLog(this.planId(), this.day(), this.minutes(), this.note);
      this.minutes.set(log.minutes);
      this.savedAt.set(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      this.changed.emit();
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }
}
