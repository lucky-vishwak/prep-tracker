import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { Auth, errorText } from '../../core/auth';
import { Profile } from '../../core/models';
import { Session } from '../../core/session';
import { SavingDots } from '../../shared/loader';

const ZONES = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];

@Component({
  selector: 'app-profile-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SavingDots],
  template: `
    <section class="box">
      <h2>Profile</h2>
      <div class="who">
        <span class="avatar">@if (session.account()?.picture) { <img [src]="session.account()!.picture" alt="" referrerpolicy="no-referrer"> } @else { {{ session.initials() }} }</span>
        <div><b>{{ session.account()?.profile?.display_name || session.account()?.name }}</b><div class="muted">Signed in with Google · {{ session.account()?.email }}</div></div>
      </div>
      @if (form(); as f) {
        <form (ngSubmit)="save()">
          <div class="fields">
            <label class="f">Display name<input class="in" name="display_name" [(ngModel)]="f.display_name" maxlength="100"></label>
            <label class="f">Email<input class="in" [value]="session.account()?.email ?? ''" readonly></label>
            <label class="f">Current role<input class="in" name="current_role" [(ngModel)]="f.current_role" placeholder="e.g. SDE-II"></label>
            <label class="f">Target role<input class="in" name="target_role" [(ngModel)]="f.target_role" placeholder="e.g. Applied AI engineer"></label>
            <label class="f">Years of experience<input class="in" type="number" min="0" max="60" name="years" [(ngModel)]="f.years_experience" placeholder="e.g. 3"></label>
            <label class="f">Time zone
              <select class="in" name="timezone" [(ngModel)]="f.timezone">
                @for (z of zones(f.timezone); track z) { <option [value]="z">{{ z }}</option> }
              </select></label>
            <label class="f">LinkedIn<input class="in" name="linkedin" [(ngModel)]="f.linkedin" placeholder="linkedin.com/in/…"></label>
            <label class="f">GitHub<input class="in" name="github" [(ngModel)]="f.github" placeholder="github.com/…"></label>
          </div>
          @if (error()) { <p class="alert">{{ error() }}</p> }
          <div class="acts">
            <button type="submit" class="btn pri" [disabled]="busy()">@if (busy()) { <app-saving-dots /> Saving } @else { Save changes }</button>
            <span class="muted" aria-live="polite">{{ status() }}</span>
            <button type="button" class="btn danger del" (click)="remove()">{{ confirming() ? 'Click again to delete everything' : 'Delete account' }}</button>
          </div>
          <p class="muted warn">Deleting your account removes your plans, logs, revision history and LLM keys. It cannot be undone.</p>
        </form>
      }
    </section>
  `,
  styles: `
    .box{border:1px solid var(--line);border-radius:10px;padding:22px;background:var(--surface)}
    h2{margin-bottom:16px}
    .who{display:flex;align-items:center;gap:16px;padding-bottom:18px;margin-bottom:18px;border-bottom:1px solid var(--line2)}
    .who b{font:600 18px var(--display)}
    .avatar{flex:none;width:64px;height:64px;border-radius:50%;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-size:22px;font-weight:600;overflow:hidden}
    .avatar img{width:100%;height:100%}
    .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:14px}
    .f{display:grid;gap:4px;font-size:13px;color:var(--mute)}
    .f .in{color:var(--ink)}
    .f .in[readonly]{color:var(--mute)}
    .alert{margin-top:16px}
    .acts{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:22px}
    .acts .pri{padding:0 22px}
    .del{margin-left:auto;font-weight:600}
    .warn{margin-top:10px;text-align:right}
  `,
})
export class ProfileSettings implements OnInit {
  private api = inject(Api);
  private auth = inject(Auth);
  readonly session = inject(Session);
  readonly form = signal<Profile | null>(null);
  readonly busy = signal(false);
  readonly status = signal('');
  readonly error = signal('');
  readonly confirming = signal(false);

  ngOnInit() {
    const p = this.session.account()?.profile;
    if (p) this.form.set({ ...p });
  }

  /** The browser's time zones, with the saved one first if it isn't among them. */
  zones(current: string) {
    return current && !ZONES.includes(current) ? [current, ...ZONES] : ZONES.length ? ZONES : [current || 'Asia/Kolkata'];
  }

  async save() {
    const f = this.form();
    if (!f) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const years = f.years_experience as number | string | null;
      this.session.account.set(await this.api.saveProfile({ ...f, years_experience: years === '' || years === null ? null : +years }));
      this.status.set('Saved');
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  async remove() {
    if (!this.confirming()) {
      this.confirming.set(true);
      setTimeout(() => this.confirming.set(false), 4000);
      return;
    }
    try {
      await this.api.deleteAccount();
      this.session.reset();
      this.auth.logout();
    } catch (e) { this.error.set(errorText(e)); }
  }
}
