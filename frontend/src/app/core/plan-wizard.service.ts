import { Injectable, signal } from '@angular/core';

export type WizardMode = 'template' | 'blank' | 'edit';
export interface WizardRequest { mode: WizardMode; planId?: string; templateKey?: string; }

/** Opens the new/edit plan wizard from anywhere (Plans, the welcome screen, the dashboard). */
@Injectable({ providedIn: 'root' })
export class PlanWizardService {
  readonly request = signal<WizardRequest | null>(null);
  open(req: WizardRequest) { this.request.set(req); }
  close() { this.request.set(null); }
}
