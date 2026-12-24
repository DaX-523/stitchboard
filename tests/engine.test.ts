import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Flow } from '../lib/flow';
import { TEMPLATES } from '../lib/templates';

const dir = mkdtempSync(join(tmpdir(), 'sb-'));
process.env.DATABASE_URL = `file:${join(dir, 't.db')}`;
let engine: typeof import('../lib/engine');
let store: typeof import('../lib/store');
beforeAll(async () => {
  engine = await import('../lib/engine');
  store = await import('../lib/store');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const flowOf = (key: string) => structuredClone(TEMPLATES.find(t => t.key === key)!.flow) as Flow;

describe('running flows on Mastra', () => {
  it('takes the No branch and skips the other one', async () => {
    const events: any[] = [];
    const r = await engine.runFlow(flowOf('support'), 'The app shows an error on login', { onEvent: e => events.push(e) });
    expect(r).toMatchObject({ status: 'done', output: '[demo] The app shows an error on login' });
    expect(events.find(e => e.type === 'finished' && e.node === 'refund').result.status).toBe('skipped');
  });

  it('stops for approval, then continues from the saved run', async () => {
    const flow = flowOf('support');
    const first = await engine.runFlow(flow, 'I was charged twice, refund please');
    expect(first).toMatchObject({ status: 'waiting', waitingFor: 'approve' });
    const yes = await engine.resumeFlow(flow, first.runId, true);
    expect(yes.output).toContain('I was charged twice');
    await expect(engine.resumeFlow(flow, first.runId, true)).rejects.toThrow('not waiting');
  });

  it('follows the No path when you refuse', async () => {
    const flow = flowOf('support');
    const first = await engine.runFlow(flow, 'I was charged twice, refund please');
    const no = await engine.resumeFlow(flow, first.runId, false);
    expect(no.output).toBe('Thanks for writing in. A teammate will check this and reply today.');
  });

  it('runs agents side by side and hands all answers to the next one', async () => {
    const r = await engine.runFlow(flowOf('panel'), 'Voice notes to tasks');
    expect(r.output).toMatch(/Customer:.*Engineer:.*Investor:/s);
  });

  it('lets an agent call a tool', async () => {
    const events: any[] = [];
    const r = await engine.runFlow(flowOf('quote'), '14 * 850 + 1200', { onEvent: e => events.push(e) });
    expect(r.output).toContain('13100');
    expect(events.find(e => e.node === 'pricer' && e.type === 'finished').toolCalls).toEqual(['calculator']);
  });

  it('reports a missing key instead of crashing', async () => {
    const flow = flowOf('quote');
    (flow.nodes[1] as any).model = 'openai/gpt-5.4-mini';
    const r = await engine.runFlow(flow, '1 + 1');
    expect(r.status).toBe('failed');
    expect(r.error).toContain('Add an API key');
  });

  it('scores test cases', async () => {
    const rows = await engine.runEvals(flowOf('quote'), [
      { input: '2 * 21', expect: '42' },
      { input: '2 * 21', expect: '43' },
    ]);
    expect(rows.map(r => r.pass)).toEqual([true, false]);
  });

  it('opens a published flow only with its own key, and keeps its runs separate', async () => {
    const flow = flowOf('support');
    const { id, key } = await store.publish(flow);
    expect(await store.openPublished(id, 'sb_wrong')).toBeNull();
    expect((await store.openPublished(id, key))?.name).toBe('Support desk');
    const r = await engine.runFlow(flow, 'refund me', { scope: id });
    await expect(engine.resumeFlow(flow, r.runId, true, { scope: 'other' })).rejects.toThrow('not waiting');
  });
});
