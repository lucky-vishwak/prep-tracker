import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AiRunService } from '../../../core/ai-run.service';
import { Api } from '../../../core/api';
import { errorText } from '../../../core/auth';
import { AiReady, AiResult, AiRunIn, LinkKind, PlanDraft } from '../../../core/models';
import { SectionLoader } from '../../../shared/loader';
import { AiFailed, AiNoKeys } from './outcomes';
import { AiCompose } from './compose';
import { AiReview } from './review';
import { AiTrace } from './trace';

/** Create with AI: describe → watch it work → review the draft. The run itself lives in AiRunService. */
@Component({
  selector: 'app-ai-planner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AiCompose, AiTrace, AiReview, AiFailed, AiNoKeys, SectionLoader],
  template: `
    @switch (phase()) {
      @case ('loading') { <div class="ld"><app-section-loader class="bare" label="Getting your models ready" /></div> }
      @case ('nokeys') { <app-ai-no-keys (leave)="leave.emit()" (manual)="manual.emit(null)" /> }
      @case ('compose') {
        <app-ai-compose [ready]="ready()" [kinds]="kinds()" [stopped]="run()?.status === 'stopped'" [initial]="run()?.input ?? null"
                        [busy]="busy()" [error]="error()" (cancel)="cancel.emit()" (start)="start($event)" />
      }
      @case ('working') {
        <app-ai-trace [run]="run()!" (background)="background.emit()" (stop)="act(svc.stop())" (routing)="toRouting()"
                      (answer)="act(svc.answer($event.step, $event.action, $event.text))" />
      }
      @case ('review') {
        <app-ai-review [run]="run()!" [refining]="busy()" [creating]="creating()" [error]="error()"
                       (restart)="composing.set(true)" (review)="toSteps($event)" (create)="create.emit(draft()!)"
                       (refine)="act(svc.refine($event))" (remove)="act(svc.removeSource($event))" />
      }
      @case ('failed') {
        <app-ai-failed [run]="run()!" [busy]="busy()" (schedule)="act(svc.scheduleRetry())" (retry)="act(svc.retry())"
                       (byHand)="manual.emit(draft())" (leave)="leave.emit()" />
      }
    }
  `,
  styles: `
    :host{display:flex;flex-direction:column;min-height:100%;margin:-24px -28px}
    .ld{padding:40px 28px}
    @media(max-width:640px){:host{margin:-24px -18px}}
  `,
})
export class AiPlanner implements OnInit {
  readonly creating = input(false);
  readonly cancel = output<void>();
  /** Close the drawer and keep the run going. */
  readonly background = output<void>();
  /** Leaving for Settings (keys or routing). */
  readonly leave = output<void>();
  readonly review = output<{ draft: PlanDraft; step: number }>();
  readonly create = output<PlanDraft>();
  /** Switch to the manual steps, with whatever draft there is. */
  readonly manual = output<PlanDraft | null>();

  readonly svc = inject(AiRunService);
  private api = inject(Api);
  private router = inject(Router);
  readonly run = this.svc.run;
  readonly ready = signal<AiReady | null>(null);
  readonly kinds = signal<LinkKind[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly composing = signal(false);

  readonly draft = computed(() => ((this.run()?.result ?? {}) as Partial<AiResult>).draft ?? null);
  readonly phase = computed(() => {
    const r = this.run(), ready = this.ready();
    if (r && !this.composing()) {
      if (r.status === 'running' || r.status === 'waiting') return 'working';
      if (r.status === 'review') return 'review';
      if (r.status === 'error' || r.status === 'scheduled') return 'failed';
    }
    if (!ready) return 'loading';
    return ready.has_keys ? 'compose' : 'nokeys';
  });

  async ngOnInit() {
    try {
      const [ready, kinds] = await Promise.all([this.api.aiReady(), this.api.linkKinds(), this.svc.loadLatest()]);
      this.ready.set(ready);
      this.kinds.set(kinds);
    } catch (e) {
      this.ready.set({ has_keys: true, chain: [], left_today: 0 });
      this.error.set(errorText(e));
    }
  }

  async start(body: AiRunIn) {
    this.error.set('');
    this.busy.set(true);
    try {
      await this.svc.start(body);
      this.composing.set(false);
    } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  async act(p: Promise<unknown>) {
    this.error.set('');
    this.busy.set(true);
    try { await p; } catch (e) { this.error.set(errorText(e)); } finally { this.busy.set(false); }
  }

  toSteps(step: number) {
    const d = this.draft();
    if (d) this.review.emit({ draft: d, step });
  }

  toRouting() {
    this.background.emit();
    this.router.navigate(['/settings/routing']);
  }
}
