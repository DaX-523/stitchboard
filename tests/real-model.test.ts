import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Flow } from '../lib/flow';
import { TEMPLATES } from '../lib/templates';

const dir = mkdtempSync(join(tmpdir(), 'sb-real-'));
process.env.DATABASE_URL = `file:${join(dir, 't.db')}`;
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const KEY = 'gsk_test_key_123';
/** Stands in for the provider and records what we send it. */
function provider(...answers: string[]) {
  const calls: { url: string; auth: string | null; body: any }[] = [];
  vi.stubGlobal('fetch', async (url: any, init: any) => {
    calls.push({ url: String(url?.url ?? url), auth: new Headers(init.headers).get('authorization'), body: JSON.parse(init.body) });
    const text = answers[Math.min(calls.length, answers.length) - 1];
    const usage = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 };
    if (calls.at(-1)!.body.stream) {
      const line = (o: object) => `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', ...o })}\n\n`;
      const sse = line({ choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] }) + line({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage }) + 'data: [DONE]\n\n';
      return new Response(sse, { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ id: '1', object: 'chat.completion', created: 1, model: 'm', usage, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }] });
  });
  return calls;
}

it('sends the visitor key to the provider and never saves it', async () => {
  const { runFlow } = await import('../lib/engine');
  const calls = provider('Total is 42');
  const flow = structuredClone(TEMPLATES[2].flow) as Flow;
  (flow.nodes[1] as any).model = 'groq/llama-3.3-70b-versatile';
  const r = await runFlow(flow, '6 * 7', { apiKey: KEY });
  expect(r.error).toBeUndefined();
  expect(r.output).toContain('Total is 42');
  expect(calls[0].url).toContain('groq.com');
  expect(calls[0].auth).toBe(`Bearer ${KEY}`);
  expect(calls[0].body.tools[0].function.name).toBe('calculator');
  for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f)).includes(KEY)).toBe(false);
});

it('drafts a flow, and asks again when the first one is broken', async () => {
  const { draftFlow } = await import('../lib/draft');
  const b = (id: string, kind: string, detail = '') => ({ id, name: id, kind, detail, word: '', uses_calculator: false, reads_web: false });
  const blocks = [b('start', 'start'), b('writer', 'agent', 'Write a note'), b('end', 'end')];
  const w = (from: string, to: string) => ({ from, to, branch: 'none' });
  const calls = provider(
    'Sure! Here is a flow for you.',
    JSON.stringify({ name: 'Notes', sample: 'Hi', blocks, wires: [w('start', 'end')] }),
    JSON.stringify({ name: 'Notes', sample: 'Buy milk and call Ravi', blocks, wires: [w('start', 'writer'), w('writer', 'end')] }),
  );
  const { flow, sample } = await draftFlow('Write a note from my message', 'groq/llama-3.3-70b-versatile', KEY);
  expect(flow.nodes).toHaveLength(3);
  expect(sample).toBe('Buy milk and call Ravi');
  expect(JSON.stringify(calls[1].body)).toContain('not JSON');
  expect(JSON.stringify(calls[2].body)).toContain('is not wired to anything');
});

it('says what was wrong when every draft fails', async () => {
  const { draftFlow } = await import('../lib/draft');
  const calls = provider(JSON.stringify({ name: 'Notes', sample: 'Hi', blocks: [], wires: [] }));
  await expect(draftFlow('Write a note from my message', 'groq/llama-3.3-70b-versatile', KEY)).rejects.toThrow(/last problem was: .+/);
  expect(calls).toHaveLength(3);
});

it('fails an agent that answers with nothing, instead of passing on an empty text', async () => {
  const { runFlow } = await import('../lib/engine');
  provider('  ');
  const flow = structuredClone(TEMPLATES[2].flow) as Flow;
  (flow.nodes[1] as any).model = 'groq/llama-3.3-70b-versatile';
  expect(await runFlow(flow, '6 * 7', { apiKey: KEY })).toMatchObject({ status: 'failed', error: expect.stringContaining('empty answer') });
});
