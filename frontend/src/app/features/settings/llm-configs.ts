import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { errorText } from '../../core/auth';
import { fmt, ymd } from '../../core/dates';
import { LlmFull, LlmIn, Provider, ProviderExtra } from '../../core/models';
import { RouterLink } from '@angular/router';
import { Cell, Column, DataTable, Row } from '../../shared/data-table';
import { SavingDots, SkeletonRows } from '../../shared/loader';
import { SideDrawer } from '../../shared/side-drawer';

interface Form { id: string | null; last4: string; name: string; provider: string; model: string; extras: Record<string, string>; api_key: string; }

@Component({
  selector: 'app-llm-configs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, DataTable, SideDrawer, SavingDots, SkeletonRows],
  template: `
    <p class="intro">Your own model API keys. Create with AI tries Groq first and falls back to your other keys by the <a routerLink="/settings/routing" class="link">default routing</a>. Each key is tested as soon as you add it, and you can test it again any time.</p>
    @if (error()) { <p class="alert">{{ error() }}</p> }
    <app-data-table title="LLM configs" [description]="configs().length + ' saved · keys are encrypted and only the last 4 characters are shown'"
      [columns]="columns" [rows]="rows()" [loading]="loading()" createLabel="Add LLM" searchPlaceholder="Search configs"
      emptyTitle="No LLMs yet" emptyText="Add a provider key to get started. All five providers below have a free tier."
      extraAction="Test" (extra)="test($event)"
      (create)="openNew()" (edit)="openEdit($event)" (remove)="remove($event)" />

    <h2 class="free">Free tiers you can add</h2>
    <div class="cat">
      @for (p of providers(); track p.key) {
        <div class="prov">
          <span class="tag" [style.background]="p.color">{{ p.label }}</span>
          <span class="models">{{ p.models.join(', ') }}</span>
          <span class="muted">{{ p.limit }}</span>
          <button type="button" class="btn out sm" (click)="openNew(p.key)">Add {{ p.short }}</button>
        </div>
      } @empty { @if (loading()) { <app-skeleton-rows label="Loading providers" /> } }
    </div>

    @if (form(); as f) {
      <app-side-drawer [title]="f.id ? 'Edit LLM config' : 'Create LLM config'" subtitle="Fields change with the provider." (closed)="form.set(null)">
        <form id="llm-form" class="stack" (ngSubmit)="save()">
          <label class="lab">Name<input class="in" name="name" [(ngModel)]="f.name" placeholder="e.g. Gemini for notes" required></label>
          <label class="lab">Provider
            <select class="in" name="provider" [ngModel]="f.provider" (ngModelChange)="setProvider($event)">
              @for (p of providers(); track p.key) { <option [value]="p.key">{{ p.label }}</option> }
            </select>
          </label>
          @if (spec(); as p) {
            <label class="lab">{{ p.model_label }}
              <select class="in" name="model" [(ngModel)]="f.model" (ngModelChange)="bump()">
                @for (m of p.models; track m) { <option [value]="m">{{ m }}</option> }
              </select>
            </label>
            @for (x of visibleExtras(); track x.key) {
              <label class="lab">{{ x.label }}{{ x.required ? ' *' : '' }}
                @if (x.kind === 'select') {
                  <select class="in" [name]="x.key" [(ngModel)]="f.extras[x.key]">
                    @for (o of x.options ?? []; track o[0]) { <option [value]="o[0]">{{ o[1] }}</option> }
                  </select>
                } @else {
                  <input class="in" [name]="x.key" [(ngModel)]="f.extras[x.key]" [placeholder]="x.placeholder ?? ''">
                }
                @if (x.help) { <span class="help">{{ x.help }}</span> }
              </label>
            }
            <label class="lab">{{ p.key_label }}{{ f.id ? '' : ' *' }}
              <input class="in" type="password" name="api_key" autocomplete="off" [(ngModel)]="f.api_key"
                [placeholder]="f.id ? 'Leave blank to keep ••••' + f.last4 : p.key_placeholder">
              <span class="help">{{ p.key_help }}</span>
            </label>
            <label class="lab">Base URL<input class="in" [value]="p.base_url" readonly></label>
            <div class="info">
              <div><b>Free limit</b><span>{{ limitFor(p, f) }}</span></div>
              <div><b>Best for</b><span>{{ p.best }}</span></div>
            </div>
          }
          @if (formError()) { <p class="alert">{{ formError() }}</p> }
        </form>
        <div drawer-footer class="foot">
          <button type="button" class="btn" (click)="form.set(null)">Cancel</button>
          <button type="submit" form="llm-form" class="btn pri" [disabled]="busy()">@if (busy()) { <app-saving-dots /> Saving } @else { {{ f.id ? 'Save changes' : 'Save LLM' }} }</button>
        </div>
      </app-side-drawer>
    }
  `,
  styles: `
    .intro{color:var(--mute);max-width:700px;margin-bottom:16px}
    .free{margin:28px 0 12px;font-size:19px}
    .cat{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:12px}
    .prov{border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:6px;background:var(--surface)}
    .prov .tag{align-self:flex-start;padding:2px 10px}
    .models{font-size:13px}
    .prov .muted{font-size:12px}
    .prov .btn{margin-top:auto;align-self:flex-start}
    .foot{display:flex;justify-content:flex-end;gap:10px}
    .info{display:grid;gap:8px;background:var(--soft);border:1px solid var(--line2);border-radius:8px;padding:12px 14px;font-size:14px}
    .info div{display:grid;grid-template-columns:100px minmax(0,1fr);gap:10px}
  `,
})
export class LlmConfigs implements OnInit {
  private api = inject(Api);
  readonly providers = signal<Provider[]>([]);
  readonly configs = signal<LlmFull[]>([]);
  readonly form = signal<Form | null>(null);
  private version = signal(0);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly loading = signal(true);
  /** How many configs are saved, for the settings menu. */
  readonly count = output<number>();
  private emitCount = effect(() => { if (!this.loading()) this.count.emit(this.configs().length); });
  readonly formError = signal('');

  readonly columns: Column[] = [{ label: 'Name' }, { label: 'Provider' }, { label: 'Model' }, { label: 'API key' }, { label: 'Status' }, { label: 'Free-tier limit' }, { label: 'Added' }];
  readonly testing = signal<Set<string>>(new Set());
  readonly rows = computed<Row<LlmFull>[]>(() => this.configs().map(c => {
    const p = this.byKey(c.provider);
    return {
      id: c.id, label: c.name, data: c,
      cells: [
        { kind: 'text', text: c.name, strong: true },
        { kind: 'badge', text: p?.short ?? c.provider, color: p?.color ?? '#69727b' },
        { kind: 'text', text: c.extras['model_id'] || c.model },
        { kind: 'mono', text: '••••' + c.key_last4 },
        this.status(c),
        { kind: 'text', text: c.limit },
        { kind: 'text', text: fmt(ymd(new Date(c.created_at)), true) },
      ],
    };
  }));
  readonly spec = computed(() => { this.version(); const f = this.form(); return f ? this.byKey(f.provider) : undefined; });
  readonly visibleExtras = computed(() => {
    this.version();
    const f = this.form();
    return (this.spec()?.extras ?? []).filter(x => !x.when || x.when === f?.model);
  });

  async ngOnInit() {
    try {
      const [p, c] = await Promise.all([this.api.providers(), this.api.llmConfigs()]);
      this.providers.set(p);
      this.configs.set(c);
    } catch (e) { this.error.set(errorText(e)); } finally { this.loading.set(false); }
  }

  private byKey(key: string) { return this.providers().find(p => p.key === key); }

  private status(c: LlmFull): Cell {
    if (this.testing().has(c.id)) return { kind: 'status', text: 'Testing…', tone: 'busy' };
    const s = c.status;
    if (s.state === 'ok') return { kind: 'status', text: 'Works', tone: 'ok' };
    if (s.state === 'limit') return { kind: 'status', text: s.note || 'Key works · daily limit reached', tone: 'warn' };
    if (s.state === 'failed') return { kind: 'status', text: 'Failed', tone: 'bad', title: s.note };
    return { kind: 'status', text: 'Not tested', tone: 'muted' };
  }

  /** One small request to check the key and find the model's current API id. */
  async test(c: LlmFull) {
    this.testing.update(s => new Set(s).add(c.id));
    try {
      const r = await this.api.testLlm(c.id);
      this.configs.update(list => list.map(x => (x.id === r.id ? r : x)));
      if (r.status.state === 'failed') this.error.set(`${r.name}: ${r.status.note}`);
      else if (this.error().startsWith(r.name + ':')) this.error.set('');
    } catch (e) { this.error.set(errorText(e)); } finally {
      this.testing.update(s => { const n = new Set(s); n.delete(c.id); return n; });
    }
  }

  private defaults(p: Provider, extras: Record<string, string> = {}) {
    const out: Record<string, string> = {};
    for (const x of p.extras) out[x.key] = extras[x.key] ?? (x.kind === 'select' ? x.options?.[0]?.[0] ?? '' : '');
    return out;
  }

  bump() { this.version.update(v => v + 1); }

  openNew(provider?: string) {
    const p = this.byKey(provider ?? '') ?? this.providers()[0];
    if (!p) return;
    this.formError.set('');
    this.form.set({ id: null, last4: '', name: '', provider: p.key, model: p.models[0], extras: this.defaults(p), api_key: '' });
  }

  openEdit(c: LlmFull) {
    const p = this.byKey(c.provider);
    if (!p) return;
    this.formError.set('');
    this.form.set({ id: c.id, last4: c.key_last4, name: c.name, provider: c.provider, model: c.model, extras: this.defaults(p, c.extras), api_key: '' });
  }

  setProvider(key: string) {
    const p = this.byKey(key);
    const f = this.form();
    if (!p || !f) return;
    this.form.set({ ...f, provider: key, model: p.models[0], extras: this.defaults(p) });
  }

  limitFor(p: Provider, f: Form) {
    return p.key === 'openrouter' && f.extras['credits'] === 'ten' ? '20 requests/min, 1,000/day' : p.limit;
  }

  private missing(f: Form): string {
    if (!f.name.trim()) return 'Give the config a name.';
    const bad = this.visibleExtras().find((x: ProviderExtra) => x.required && !f.extras[x.key]?.trim());
    if (bad) return `${bad.label} is required.`;
    if (!f.id && f.api_key.trim().length < 8) return 'Paste the API key.';
    return '';
  }

  async save() {
    const f = this.form();
    if (!f) return;
    const err = this.missing(f);
    if (err) { this.formError.set(err); return; }
    const visible = new Set(this.visibleExtras().map(x => x.key));
    const body: LlmIn = {
      name: f.name.trim(), provider: f.provider, model: f.model, api_key: f.api_key.trim(),
      extras: Object.fromEntries(Object.entries(f.extras).filter(([k, v]) => visible.has(k) && v.trim()).map(([k, v]) => [k, v.trim()])),
    };
    this.busy.set(true);
    try {
      const saved = f.id ? await this.api.updateLlm(f.id, body) : await this.api.createLlm(body);
      this.configs.update(list => (f.id ? list.map(c => (c.id === saved.id ? saved : c)) : [saved, ...list]));
      this.form.set(null);
      if (!f.id || body.api_key || saved.status.state === 'untested') void this.test(saved);
    } catch (e) { this.formError.set(errorText(e)); } finally { this.busy.set(false); }
  }

  async remove(c: LlmFull) {
    try {
      await this.api.deleteLlm(c.id);
      this.configs.update(list => list.filter(x => x.id !== c.id));
    } catch (e) { this.error.set(errorText(e)); }
  }
}
