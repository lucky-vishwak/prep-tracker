import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmtDay, hm } from '../../core/dates';
import { Track } from '../../core/models';

/** Minutes per track for one day, with ±15 steppers and a note. */
@Component({
  selector: 'app-day-log',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <div class="between">
      <h2>Log {{ isToday() ? 'today' : fmtDay(day()) }}</h2>
      <span class="muted">{{ total() }} of {{ target() }} min</span>
    </div>
    @if (!isToday()) { <button type="button" class="btn ghost sm back" (click)="backToToday.emit()">Back to today</button> }
    <div class="rows">
      @for (t of tracks(); track t.id) {
        <div class="r">
          <span class="row name"><i class="dot" [style.background]="t.color"></i>{{ t.name }}</span>
          <span class="step">
            <button type="button" class="btn sm icon-btn" [attr.aria-label]="'Less ' + t.name" (click)="bump(t.id, -15)">−</button>
            <input class="in" type="number" min="0" max="1440" step="5" [attr.aria-label]="t.name + ' minutes'"
              [ngModel]="minutes()[t.id] || 0" (ngModelChange)="set(t.id, $event)">
            <button type="button" class="btn sm icon-btn" [attr.aria-label]="'More ' + t.name" (click)="bump(t.id, 15)">+</button>
          </span>
        </div>
      }
    </div>
    <label class="lab">Note<textarea class="in" rows="2" [(ngModel)]="note" placeholder="What did you cover?"></textarea></label>
    @if (error()) { <p class="alert">{{ error() }}</p> }
    <div class="between">
      <span class="muted">{{ saved() ? 'Saved · ' + hm(total()) + ' logged' : '' }}</span>
      <button type="button" class="btn pri" [disabled]="busy()" (click)="save()">Save day</button>
    </div>
  `,
  styles: `
    :host{display:grid;gap:14px}
    .back{justify-self:start;margin-top:-8px}
    .rows{display:grid;gap:8px}
    .r{display:flex;justify-content:space-between;align-items:center;gap:12px}
    .name{font-weight:500}
    .step{display:flex;gap:6px;align-items:center}
    .step .in{width:72px;text-align:center;font-variant-numeric:tabular-nums;padding:0 4px}
    .step .icon-btn{width:36px;font-size:18px}
  `,
})
export class DayLogCard {
  private api = inject(Api);
  readonly planId = input.required<string>();
  readonly day = input.required<string>();
  readonly isToday = input(true);
  readonly tracks = input.required<Track[]>();
  readonly changed = output<void>();
  readonly backToToday = output<void>();

  readonly minutes = signal<Record<string, number>>({});
  readonly target = signal(0);
  readonly busy = signal(false);
  readonly saved = signal(false);
  readonly error = signal('');
  note = '';
  readonly fmtDay = fmtDay;
  readonly hm = hm;

  constructor() {
    effect(async () => {
      const [id, day] = [this.planId(), this.day()];
      this.saved.set(false);
      try {
        const log = await this.api.log(id, day);
        this.minutes.set(log.minutes);
        this.note = log.note;
        this.target.set(log.target);
      } catch (e) { this.error.set(errorText(e)); }
    });
  }

  total() { return Object.values(this.minutes()).reduce((a, b) => a + (b || 0), 0); }
  set(id: string, v: number) { this.minutes.update(m => ({ ...m, [id]: Math.max(0, Math.min(1440, Math.round(+v || 0))) })); this.saved.set(false); }
  bump(id: string, d: number) { this.set(id, (this.minutes()[id] || 0) + d); }

  async save() {
    this.busy.set(true);
    this.error.set('');
    try {
      const log = await this.api.saveLog(this.planId(), this.day(), this.minutes(), this.note);
      this.minutes.set(log.minutes);
      this.saved.set(true);
      this.changed.emit();
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }
}
