import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Api } from '../../core/api';
import { Flow, FlowNode, LlmFull, Routing } from '../../core/models';
import { ModelRouting } from './model-routing';

const key = (id: string, display: string, ctx: number, kind: 'chat' | 'rerank' = 'chat', used = 0): LlmFull => ({
  id, name: id, provider: 'groq', model: display, extras: {}, key_last4: '1234', limit: '', created_at: '2026-12-01T00:00:00Z',
  display, color: '#b4470a', kind, ctx, speed: 'fast',
  status: { state: 'ok', note: '', tested_at: null },
  usage: { used, limit: 1000, per: 'today', rpm: 30, reset: '2026-12-15T00:00:00Z', out_until: null },
});
const node = (id: string, share = 50): FlowNode => ({ config_id: id, conds: { rate: true, daily: true, timeout: true, error: true, bad: false }, share });
const flow = (ids: string[], extra: Partial<Flow> = {}): Flow => ({ strategy: 'order', final: 'pause', threshold: '32', lanes: [ids.map(i => node(i))], ...extra });

function routing(): Routing {
  const flows = { plan: flow(['groq', 'gemini']), read: flow(['groq', 'gemini']), quick: flow(['groq']), embed: flow(['rr'], { final: 'stop' }) };
  return {
    jobs: [
      { key: 'plan', label: 'Plan from a description', sub: 'Create with AI', kind: 'chat', needs: 'Long JSON answers.' },
      { key: 'read', label: 'Read sources', sub: 'Pages', kind: 'chat', needs: '' },
      { key: 'quick', label: 'Quick replies', sub: 'Short', kind: 'chat', needs: '' },
      { key: 'embed', label: 'Search my notes', sub: 'Rerank', kind: 'rerank', needs: '' },
    ],
    flows, saved: false, problems: {}, defaults: structuredClone(flows),
  };
}

describe('ModelRouting', () => {
  let api: jasmine.SpyObj<Api>;

  async function make() {
    api = jasmine.createSpyObj<Api>('Api', ['routing', 'llmConfigs', 'saveRouting', 'testRouting']);
    api.routing.and.resolveTo(routing());
    api.llmConfigs.and.resolveTo([key('groq', 'Groq · gpt-oss-120b', 128, 'chat', 900), key('gemini', 'Gemini Flash', 1000), key('rr', 'Cohere · Rerank', 4, 'rerank')]);
    api.saveRouting.and.callFake(async flows => ({ ...routing(), flows, saved: true }));
    TestBed.configureTestingModule({ imports: [ModelRouting], providers: [provideRouter([]), { provide: Api, useValue: api }] });
    const f = TestBed.createComponent(ModelRouting);
    await f.componentInstance.ngOnInit();
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement };
  }

  it('shows usage, the job tabs and the ranked models', async () => {
    const { el } = await make();
    expect(el.querySelectorAll('.uc').length).toBe(3);
    expect(el.querySelector('.uc .chip')?.textContent).toContain('Near limit'); // 900 of 1000
    expect([...el.querySelectorAll('[role=tab] .tl')].map(t => t.textContent)).toEqual(['Plan from a description', 'Read sources', 'Quick replies', 'Search my notes']);
    expect([...el.querySelectorAll('.node b')].map(b => b.textContent)).toEqual(['Groq · gpt-oss-120b', 'Gemini Flash']);
    expect(el.querySelectorAll('.conds').length).toBe(1); // one arrow between two models
  });

  it('only offers models that can do the job', async () => {
    const { c } = await make();
    expect(c.options(0)).toEqual([{ id: 'rr', label: 'Cohere · Rerank · rr', bad: 'rerank only, can’t write text' }]);
    c.pickJob('embed');
    expect(c.options(0).every(o => o.bad === 'not an embedding or rerank model')).toBeTrue();
  });

  it('rebuilds lanes when the strategy changes', async () => {
    const { c } = await make();
    c.setStrategy('size');
    let f = c.flow()!;
    expect(f.lanes.length).toBe(2);
    expect(f.lanes[0].map(n => n.config_id)).toEqual(['gemini', 'groq']); // long context first, plus one fast model
    expect(f.lanes[1].map(n => n.config_id)).toEqual(['groq']);
    c.setStrategy('spread');
    f = c.flow()!;
    expect(f.lanes.length).toBe(1);
    expect(f.lanes[0].map(n => n.share)).toEqual([50, 50]);
    expect(c.dirty()).toBeTrue();
  });

  it('edits a flow and reports problems', async () => {
    const { c } = await make();
    c.move(0, 0, 1);
    expect(c.flow()!.lanes[0].map(n => n.config_id)).toEqual(['gemini', 'groq']);
    c.toggleCond(0, 0, 'bad');
    expect(c.flow()!.lanes[0][0].conds.bad).toBeTrue();
    c.removeNode(0, 0);
    c.removeNode(0, 0);
    expect(c.problems()).toBe('A path has no model, so some jobs will fail.');
    c.pickAdd(0, 'groq');
    c.add(0);
    expect(c.flow()!.lanes[0].map(n => n.config_id)).toEqual(['groq']);
    c.setStrategy('spread');
    c.setShare(0, 0, 30);
    expect(c.problems()).toBe('Shares add up to 30%. They are scaled to 100% when saved.');
  });

  it('saves, discards and resets', async () => {
    const { c } = await make();
    c.setFinal('stop');
    expect(c.canTest()).toBeFalse(); // the test runs the saved routing, so save first
    await c.save();
    expect(api.saveRouting).toHaveBeenCalledWith(jasmine.objectContaining({ plan: jasmine.objectContaining({ final: 'stop' }) }));
    expect(c.saveText()).toBe('Saved. New jobs use this routing.');
    expect(c.dirty()).toBeFalse();

    c.removeNode(0, 0);
    c.discard();
    expect(c.flow()!.lanes[0].length).toBe(2);
    c.setStrategy('spread');
    c.reset();
    expect(c.flow()!.strategy).toBe('order');
  });

  it('shows what a flow test did', async () => {
    const { c, f, el } = await make();
    api.testRouting.and.resolveTo({
      ok: true, requests: 2, seconds: 3,
      attempts: [
        { config_id: 'groq', model: 'Groq · gpt-oss-120b', outcome: 'rate', message: 'Rate limited (429)', ms: 300 },
        { config_id: 'gemini', model: 'Gemini Flash', outcome: 'ok', message: '', ms: 2400 },
      ],
    });
    await c.test();
    f.detectChanges();
    expect(api.testRouting).toHaveBeenCalledWith('plan');
    expect(el.querySelector('.result')?.textContent).toContain('1 model skipped or failed, then Gemini Flash answered in 2.4 s. Used 2 requests.');
    expect([...el.querySelectorAll('.tres')].map(t => t.textContent)).toEqual(['Rate limited (429) · 0.3 s', 'Answered in 2.4 s']);
  });
});
