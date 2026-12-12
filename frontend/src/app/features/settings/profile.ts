import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { Auth, errorText } from '../../core/auth';
import { Profile } from '../../core/models';
import { Session } from '../../core/session';

@Component({
  selector: 'app-profile-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <h2>Profile</h2>
    @if (form(); as f) {
      <form class="card stack" (ngSubmit)="save()">
        <div class="who">
          <span class="avatar">{{ session.initials() }}</span>
          <span><b>{{ session.account()?.name }}</b><span class="muted">{{ session.account()?.email }} · signed in with Google</span></span>
        </div>
        <div class="grid2">
          <label class="lab">Display name<input class="in" name="display_name" [(ngModel)]="f.display_name" maxlength="100"></label>
          <label class="lab">Time zone<input class="in" name="timezone" [(ngModel)]="f.timezone" placeholder="Asia/Kolkata"></label>
          <label class="lab">Current role<input class="in" name="current_role" [(ngModel)]="f.current_role" placeholder="SDE-II"></label>
          <label class="lab">Target role<input class="in" name="target_role" [(ngModel)]="f.target_role" placeholder="Applied AI engineer"></label>
          <label class="lab">Years of experience<input class="in" type="number" min="0" max="60" name="years" [(ngModel)]="f.years_experience"></label>
          <span></span>
          <label class="lab">LinkedIn<input class="in" type="url" name="linkedin" [(ngModel)]="f.linkedin" placeholder="https://linkedin.com/in/…"></label>
          <label class="lab">GitHub<input class="in" type="url" name="github" [(ngModel)]="f.github" placeholder="https://github.com/…"></label>
        </div>
        @if (error()) { <p class="alert">{{ error() }}</p> }
        <div class="between">
          <span class="muted" aria-live="polite">{{ status() }}</span>
          <button type="submit" class="btn pri" [disabled]="busy()">Save profile</button>
        </div>
      </form>
    }
    <section class="card danger">
      <div><b>Delete account</b><p class="muted">Removes your plans, logs, revision history and LLM keys. This cannot be undone.</p></div>
      <button type="button" class="btn danger" (click)="remove()">{{ confirming() ? 'Click again to delete everything' : 'Delete account' }}</button>
    </section>
  `,
  styles: `
    :host{display:grid;gap:16px}
    .who{display:flex;align-items:center;gap:14px;padding-bottom:16px;border-bottom:1px solid var(--line2)}
    .who>span:last-child{display:grid}
    .avatar{width:48px;height:48px;border-radius:50%;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-weight:600;flex:none}
    .danger{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;border-color:var(--red);margin-top:12px}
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
