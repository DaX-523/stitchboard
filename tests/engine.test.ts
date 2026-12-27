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

/** An example whose writing agents repeat the message, so that a test can follow it through the flow. */
const flowOf = (key: string) => {
  const flow = structuredClone(TEMPLATES.find(t => t.key === key)!.flow) as Flow;
  for (const n of flow.nodes) if (n.kind === 'agent' && n.id !== 'sorter' && n.id !== 'pricer') n.instructions = 'Reply to the message.';
  return flow;
};

describe('running flows on Mastra', () => {
  it('takes the No branch and skips the other one', async () => {
    const events: any[] = [];
    const r = await engine.runFlow(flowOf('support'), 'The app shows an error on login', { onEvent: e => events.push(e) });
    expect(r).toMatchObject({ status: 'done', output: expect.stringContaining('The app shows an error on login') });
    expect(events.find(e => e.type === 'finished' && e.node === 'refund').result.status).toBe('skipped');
  });

  it('stops for approval, then continues from the saved run', async () => {
    const flow = flowOf('support');
    const first = await engine.runFlow(flow, 'I was charged twice, refund please');
    expect(first).toMatchObject({ status: 'waiting', waitingFor: 'approve', question: 'Send this refund reply?', text: expect.stringContaining('charged twice') });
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

  it('waits for two approvals in the same column, one after the other', async () => {
    const at = { x: 0, y: 0 };
    const flow: Flow = {
      name: 'Two',
      nodes: [
        { id: 'start', name: 'In', kind: 'start', ...at },
        { id: 'legal', name: 'Legal', kind: 'approval', question: 'Legal ok?', ...at },
        { id: 'money', name: 'Money', kind: 'approval', question: 'Money ok?', ...at },
        { id: 'done', name: 'Out', kind: 'end', ...at },
      ],
      edges: [
        { id: '1', from: 'start', to: 'legal' }, { id: '2', from: 'start', to: 'money' },
        { id: '3', from: 'legal', to: 'done', branch: 'yes' }, { id: '4', from: 'money', to: 'done', branch: 'yes' },
      ],
    };
    const first = await engine.runFlow(flow, 'Contract');
    expect(first.status).toBe('waiting');
    const second = await engine.resumeFlow(flow, first.runId, true);
    expect(second).toMatchObject({ status: 'waiting' });
    expect(second.waitingFor).not.toBe(first.waitingFor);
    const last = await engine.resumeFlow(flow, first.runId, false);
    expect(last).toMatchObject({ status: 'done', output: 'Contract' });
  });

  it('keeps test rows in order when cases run at the same time', async () => {
    const cases = Array.from({ length: 12 }, (_, i) => ({ input: `${i} + 1`, expect: `Total: ${i + 1} Valid` }));
    const rows = await engine.runEvals(flowOf('quote'), cases);
    expect(rows.map(r => r.input)).toEqual(cases.map(c => c.input));
    expect(rows.every(r => r.pass)).toBe(true);
  });

  it('scores test cases', async () => {
    const rows = await engine.runEvals(flowOf('quote'), [
      { input: '2 * 21', expect: '42' },
      { input: '2 * 21', expect: '43' },
    ]);
    expect(rows.map(r => r.pass)).toEqual([true, false]);
  });

  it('can test both answers to an approval', async () => {
    const flow = {
      name: 'x',
      nodes: [
        { id: 'start', name: 'Start', kind: 'start', x: 0, y: 0 }, { id: 'ask', name: 'Ask', kind: 'approval', question: 'ok?', x: 0, y: 0 },
        { id: 'a', name: 'A', kind: 'text', template: 'sent', x: 0, y: 0 }, { id: 'b', name: 'B', kind: 'text', template: 'held', x: 0, y: 0 }, { id: 'end', name: 'End', kind: 'end', x: 0, y: 0 },
      ],
      edges: [{ id: '1', from: 'start', to: 'ask' }, { id: '2', from: 'ask', to: 'a', branch: 'yes' }, { id: '3', from: 'ask', to: 'b', branch: 'no' }, { id: '4', from: 'a', to: 'end' }, { id: '5', from: 'b', to: 'end' }],
    } as Flow;
    const rows = await engine.runEvals(flow, [{ input: 'hi', expect: 'sent' }, { input: 'hi', expect: 'held', refuse: true }]);
    expect(rows.map(r => [r.output, r.pass])).toEqual([['sent', true], ['held', true]]);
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
