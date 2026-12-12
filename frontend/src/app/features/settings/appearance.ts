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
      <div class="between"><h2>Appearance</h2><span class="muted" aria-live="polite">{{ status() }}</span></div>
      @if (error()) { <p class="alert">{{ error() }}</p> }
      <section class="card">
        <div class="set">
          <div><b>Theme</b><p class="muted">System follows your device.</p></div>
          <div class="seg" role="group" aria-label="Theme">
            @for (o of themes; track o[0]) { <button type="button" [attr.aria-pressed]="p.theme === o[0]" (click)="save({ theme: o[0] })">{{ o[1] }}</button> }
          </div>
        </div>
        <div class="set">
          <div><b>Density</b><p class="muted">Compact fits more rows on screen.</p></div>
          <div class="seg" role="group" aria-label="Density">
            @for (o of densities; track o[0]) { <button type="button" [attr.aria-pressed]="p.density === o[0]" (click)="save({ density: o[0] })">{{ o[1] }}</button> }
          </div>
        </div>
        <div class="set">
          <div><b>Week starts on</b><p class="muted">Used by the dashboard calendar.</p></div>
          <div class="seg" role="group" aria-label="Week starts on">
            @for (o of weekStarts; track o[0]) { <button type="button" [attr.aria-pressed]="p.week_start === o[0]" (click)="save({ week_start: o[0] })">{{ o[1] }}</button> }
          </div>
        </div>
        <div class="set">
          <div><b>Default plan</b><p class="muted">The plan the dashboard, board and revision open with.</p></div>
          <select class="in pick" aria-label="Default plan" [ngModel]="activeId()" (ngModelChange)="activate($event)" [disabled]="!session.plans().length">
            @for (pl of session.plans(); track pl.id) { <option [value]="pl.id">{{ pl.name }}</option> } @empty { <option>No plans yet</option> }
          </select>
        </div>
      </section>
      <h2 class="sub">Reminders</h2>
      <section class="card">
        <div class="set">
          <div><b>Revision reminder</b><p class="muted">On revision days.</p></div>
          <input class="in time" type="time" aria-label="Revision reminder" [ngModel]="p.revision_reminder" (change)="save({ revision_reminder: $any($event.target).value })">
        </div>
        <div class="set">
          <div><b>Log reminder</b><p class="muted">If nothing is logged yet that day.</p></div>
          <input class="in time" type="time" aria-label="Log reminder" [ngModel]="p.log_reminder" (change)="save({ log_reminder: $any($event.target).value })">
        </div>
        <label class="set check"><span><b>Email reminders</b><span class="muted">Send the reminders above by email too.</span></span>
          <input type="checkbox" [checked]="p.email_reminders" (change)="save({ email_reminders: $any($event.target).checked })"></label>
        <label class="set check"><span><b>Weekly summary</b><span class="muted">Hours, topics done and what's due, every Monday.</span></span>
          <input type="checkbox" [checked]="p.weekly_summary" (change)="save({ weekly_summary: $any($event.target).checked })"></label>
      </section>
    }
  `,
  styles: `
    :host{display:grid;gap:16px}
    .card{display:grid;padding:0 var(--pad)}
    .set{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px 24px;padding:16px 0;border-bottom:1px solid var(--line2)}
    .set:last-child{border-bottom:0}
    .check{cursor:pointer}
    .check>span{display:grid}
    .seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .seg button{border:0;background:var(--surface);padding:0 16px;height:38px;cursor:pointer;font-weight:500;border-left:1px solid var(--line)}
    .seg button:first-child{border-left:0}
    .seg button[aria-pressed=true]{background:var(--ink);color:var(--on-ink)}
    .pick{width:min(280px,100%)}
    .time{width:130px}
    .sub{margin-top:16px}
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
