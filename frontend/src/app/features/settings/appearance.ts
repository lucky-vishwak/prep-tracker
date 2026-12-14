import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { Preferences } from '../../core/models';
import { Session } from '../../core/session';

/** Theme, density, default plan, week start and reminders. Every change saves straight away. */
@Component({
  selector: 'app-appearance-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    @if (prefs(); as p) {
      <section class="box">
        <div class="between"><h2>Appearance</h2><span class="muted" aria-live="polite">{{ status() }}</span></div>
        @if (error()) { <p class="alert">{{ error() }}</p> }
        <div class="set">
          <div><b>Theme</b><div class="muted">Light, dark or match your device</div></div>
          <span class="seg" role="group" aria-label="Theme">
            @for (o of themes; track o[0]) { <button type="button" [attr.aria-pressed]="p.theme === o[0]" (click)="save({ theme: o[0] })">{{ o[1] }}</button> }
          </span>
        </div>
        <div class="set">
          <div><b>Density</b><div class="muted">Compact fits more rows on the board and tables</div></div>
          <select class="in sel" aria-label="Density" [ngModel]="p.density" (ngModelChange)="save({ density: $event })">
            @for (o of densities; track o[0]) { <option [value]="o[0]">{{ o[1] }}</option> }
          </select>
        </div>
        <div class="fields">
          <label class="f">Default plan
            <select class="in" [ngModel]="activeId()" (ngModelChange)="activate($event)" [disabled]="!session.plans().length">
              @for (pl of session.plans(); track pl.id) { <option [value]="pl.id">{{ pl.name }}</option> } @empty { <option>No plans yet</option> }
            </select></label>
          <label class="f">Week starts on
            <select class="in" [ngModel]="p.week_start" (ngModelChange)="save({ week_start: $event })">
              @for (o of weekStarts; track o[0]) { <option [value]="o[0]">{{ o[1] }}</option> }
            </select></label>
          <label class="f">Revision reminder<input class="in" type="time" [ngModel]="p.revision_reminder" (change)="save({ revision_reminder: $any($event.target).value })"></label>
          <label class="f">Log-your-day reminder<input class="in" type="time" [ngModel]="p.log_reminder" (change)="save({ log_reminder: $any($event.target).value })"></label>
        </div>
        <label class="check"><input type="checkbox" [checked]="p.email_reminders" (change)="save({ email_reminders: $any($event.target).checked })">
          <span><b>Email reminders</b><span class="muted">Send the reminders above by email too.</span></span></label>
        <label class="check"><input type="checkbox" [checked]="p.weekly_summary" (change)="save({ weekly_summary: $any($event.target).checked })">
          <span><b>Weekly summary</b><span class="muted">Hours, topics done and what's due, every Monday.</span></span></label>
        <p class="muted">Changes save as you make them.</p>
      </section>
    }
  `,
  styles: `
    .box{border:1px solid var(--line);border-radius:10px;padding:22px;display:flex;flex-direction:column;gap:20px;background:var(--surface)}
    .set{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding-bottom:18px;border-bottom:1px solid var(--line2)}
    .set b,.check b{font-weight:600}
    .seg{display:flex;padding:3px;background:var(--panel2);border:1px solid var(--line);border-radius:8px}
    .seg button{height:38px;padding:0 16px;border:0;border-radius:6px;background:transparent;font-size:14px;font-weight:600;cursor:pointer}
    .seg button[aria-pressed=true]{background:var(--ink);color:var(--on-ink)}
    .sel{width:auto}
    .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:14px}
    .f{display:grid;gap:4px;font-size:13px;color:var(--mute)}
    .f .in{color:var(--ink)}
    .check{display:flex;align-items:flex-start;gap:12px;cursor:pointer}
    .check>span{display:grid}
  `,
})
export class AppearanceSettings {
  private api = inject(Api);
  readonly session = inject(Session);
  readonly prefs = computed(() => this.session.account()?.preferences ?? null);
  readonly activeId = computed(() => this.session.activePlan()?.id ?? '');
  readonly status = signal('');
  readonly error = signal('');
  readonly themes = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']] as const;
  readonly densities = [['comfortable', 'Comfortable'], ['compact', 'Compact']] as const;
  readonly weekStarts = [['monday', 'Monday'], ['sunday', 'Sunday']] as const;

  async save(change: Partial<Preferences>) {
    const account = this.session.account();
    if (!account) return;
    const prefs = { ...account.preferences, ...change };
    this.session.account.set({ ...account, preferences: prefs }); // apply right away
    this.status.set('Saving…');
    this.error.set('');
    try {
      this.session.account.set(await this.api.savePreferences(prefs));
      this.status.set('Saved');
    } catch (e) {
      this.session.account.set(account);
      this.error.set(errorText(e));
      this.status.set('');
    }
  }

  async activate(id: string) {
    try {
      await this.api.activatePlan(id);
      await this.session.reloadPlans();
      this.status.set('Saved');
    } catch (e) { this.error.set(errorText(e)); }
  }
}
