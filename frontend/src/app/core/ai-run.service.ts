import { Injectable, inject, signal } from '@angular/core';
import { Api } from './api';
import { AiRun, AiRunIn } from './models';

const POLL: Partial<Record<AiRun['status'], number>> = { running: 1200, waiting: 2500, scheduled: 30000 };

/**
 * The current Create with AI run. Lives at the root so a run keeps going (and keeps being polled) after the
 * drawer closes: "Run in background".
 */
@Injectable({ providedIn: 'root' })
export class AiRunService {
  private api = inject(Api);
  readonly run = signal<AiRun | null>(null);
  /** Set when the user closes the drawer on a running draft; the shell shows a chip until they come back. */
  readonly background = signal(false);
  private timer?: ReturnType<typeof setTimeout>;
  private loaded = false;

  async loadLatest() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const r = await this.api.latestAi();
      this.set(r);
      if (r && ['running', 'waiting', 'scheduled', 'review'].includes(r.status)) this.background.set(true);
    } catch { /* no run to resume */ }
  }

  set(r: AiRun | null) {
    this.run.set(r);
    clearTimeout(this.timer);
    const delay = r ? POLL[r.status] : undefined;
    if (r && delay) this.timer = setTimeout(() => this.poll(r.id), delay);
  }

  private async poll(id: string) {
    try { if (this.run()?.id === id) this.set(await this.api.aiRun(id)); } catch { this.timer = setTimeout(() => this.poll(id), 5000); }
  }

  async start(body: AiRunIn) { this.set(await this.api.startAi(body)); }
  async answer(step: string, action: 'paste' | 'skip', text = '') { this.set(await this.api.answerAi(this.id(), step, action, text)); }
  async stop() { this.set(await this.api.stopAi(this.id())); }
  async retry() { this.set(await this.api.retryAi(this.id())); }
  async scheduleRetry() { this.set(await this.api.scheduleAi(this.id())); }
  async refine(ask: string) { this.set(await this.api.refineAi(this.id(), ask)); }
  async removeSource(url: string) { this.set(await this.api.removeAiSource(this.id(), url)); }

  /** The draft became a plan, or was thrown away: forget the run. */
  async done() {
    const r = this.run();
    this.set(null);
    this.background.set(false);
    if (r) { try { await this.api.doneAi(r.id); } catch { /* already gone */ } }
  }

  private id() { const r = this.run(); if (!r) throw new Error('No run'); return r.id; }
}
