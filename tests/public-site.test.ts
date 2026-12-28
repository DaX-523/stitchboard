import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Flow } from '../lib/flow';
import { TEMPLATES } from '../lib/templates';

const dir = mkdtempSync(join(tmpdir(), 'sb-'));
process.env.DATABASE_URL = `file:${join(dir, 't.db')}`;
process.env.PUBLIC_SITE = '1';
process.env.CRON_SECRET = 'cron-test';
// Both would open the server's own keys anywhere else.
process.env.ALLOW_SERVER_KEYS = '1';
process.env.OPENAI_API_KEY = 'server-key-that-must-stay-unused';

type Handler = (req: Request, ctx?: any) => Promise<Response>;
let run: Handler, evals: Handler, draft: Handler, publishRoute: Handler, v1: Handler, cleanup: Handler;
let store: typeof import('../lib/store');
let limits: typeof import('../lib/limits');
let site: typeof import('../lib/site');
beforeAll(async () => {
  store = await import('../lib/store');
  limits = await import('../lib/limits');
  site = await import('../lib/site');
  run = (await import('../app/api/run/route')).POST;
  evals = (await import('../app/api/evals/route')).POST;
  draft = (await import('../app/api/draft/route')).POST;
  publishRoute = (await import('../app/api/publish/route')).POST;
  v1 = (await import('../app/api/v1/flows/[id]/run/route')).POST;
  cleanup = (await import('../app/api/cleanup/route')).GET;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const forget = () => (globalThis as { sbShut?: Map<string, unknown> }).sbShut?.clear();
beforeEach(async () => {
  await (await store.db()).execute('DELETE FROM visits');
  forget();
});

/** An example whose writing agents repeat the message, so that a test can follow it through the flow. */
const flowOf = (key: string) => {
  const flow = structuredClone(TEMPLATES.find(t => t.key === key)!.flow) as Flow;
  for (const n of flow.nodes) if (n.kind === 'agent' && n.id !== 'sorter' && n.id !== 'pricer') n.instructions = 'Reply to the message.';
  return flow;
};
const refund = 'I was charged twice, refund please';
let visitors = 0;
/** Every request comes from a new visitor unless the test names one, because a visitor gets only two runs. */
const ask = (body: unknown, ip = `198.18.${visitors >> 8}.${visitors++ & 255}`, headers: Record<string, string> = {}) =>
  new Request('http://site.test/api', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers } });
const ME = '203.0.113.7';
const outcome = async (res: Response) => JSON.parse((await res.text()).trim().split('\n').pop()!);
/** Waits until the run is over, then gives the status of the answer. */
const status = async (res: Promise<Response>) => { const r = await res; await r.clone().text(); return r.status; };
const withAgent = (patch: object): Flow => {
  const f = flowOf('quote');
  Object.assign(f.nodes[1], patch);
  return f;
};
const fillUp = async (runs: number, who: string, hoursAgo = 0, kind = 'run') =>
  (await store.db()).execute({ sql: 'INSERT INTO visits VALUES (?, ?, ?, ?)', args: [who, kind, Math.floor(Date.now() / 3_600_000) - hoursAgo, runs] });
const me = (ip = ME) => limits.visitor(ask({}, ip));
const saved = async () => Number((await (await store.db()).execute('SELECT COUNT(*) AS n FROM mastra_workflow_snapshot')).rows[0].n);
const age = async (runId: string, hours: number) => {
  const then = Date.now() - hours * 3_600_000;
  const client = await store.db();
  await client.execute({ sql: 'UPDATE mastra_workflow_snapshot SET createdAt = :t, updatedAt = :t WHERE run_id = :runId', args: { t: new Date(then).toISOString(), runId } });
  await client.execute({ sql: 'UPDATE mastra_workflow_run_owners SET updatedAt = :then WHERE runId = :runId', args: { then, runId } });
};

describe('what is switched off', () => {
  it('is public on Vercel unless told otherwise', () => {
    vi.stubEnv('PUBLIC_SITE', '');
    expect(site.isPublic()).toBe(false);
    vi.stubEnv('VERCEL', '1');
    expect(site.isPublic()).toBe(true);
    vi.stubEnv('PUBLIC_SITE', '0');
    expect(site.isPublic()).toBe(false);
    vi.unstubAllEnvs();
  });

  it('never uses a key of the server, even when the setting says so', async () => {
    const r = await run(ask({ flow: withAgent({ model: 'openai/gpt-5.4-mini' }), input: '1 + 1' }));
    expect([r.status, (await r.json()).error]).toEqual([400, expect.stringContaining('Add an API key')]);
    const d = await draft(ask({ description: 'Sort my mail for me', model: 'openai/gpt-5.4-mini' }));
    expect(await d.json()).toEqual({ error: expect.stringContaining('Add an API key') });
  });

  it('sends a key only to the companies on the list', async () => {
    const r = await outcome(await run(ask({ flow: withAgent({ model: 'vercel/openai/gpt-5.4-mini' }), input: '1 + 1' }, undefined, { 'x-model-key': 'k' })));
    expect(r.error).toContain('This demo site cannot use');
  });

  it('does not publish, and does not run published flows', async () => {
    expect((await publishRoute(ask({ flow: flowOf('quote') }))).status).toBe(403);
    await expect(store.publish(flowOf('quote'))).rejects.toThrow('Publishing is off');
    expect((await v1(ask({ input: 'x' }), { params: Promise.resolve({ id: 'any' }) })).status).toBe(403);
  });

  it('refuses the web page tool in a run, a test and a direct call', async () => {
    const flow = withAgent({ tools: ['read_page'] });
    expect((await outcome(await run(ask({ flow, input: 'https://example.com' })))).error).toContain('that tool is off');
    const t = await evals(ask({ flow, cases: [{ input: 'a', expect: 'b' }] }));
    expect([t.status, (await t.json()).error]).toEqual([400, expect.stringContaining('that tool is off')]);
    const { readPage } = await import('../lib/tools');
    await expect(readPage('https://example.com')).rejects.toThrow('off on this demo site');
  });

  it('leaves the web page tool out of a drafted flow', async () => {
    const { toFlow } = await import('../lib/draft');
    const block = { name: 'B', detail: 'Read it', word: '', uses_calculator: false, reads_web: false };
    const flow = toFlow({
      name: 'F',
      blocks: [{ ...block, id: 'start', kind: 'start' }, { ...block, id: 'reader', kind: 'agent', reads_web: true }, { ...block, id: 'end', kind: 'end' }],
      wires: [{ from: 'start', to: 'reader', branch: 'none' }, { from: 'reader', to: 'end', branch: 'none' }],
    }, 'demo');
    expect(flow.nodes[1]).toMatchObject({ kind: 'agent', tools: [] });
  });
});

describe('limits for each visitor', () => {
  const sum = (ip?: string) => run(ask({ flow: flowOf('quote'), input: '1 + 1' }, ip));
  const said = async (res: Promise<Response>) => { const r = await res; return [r.status, (await r.json()).error]; };

  it('gives one visitor two runs, then a day of rest, and leaves the others alone', async () => {
    expect([await status(sum(ME)), await status(sum(ME))]).toEqual([200, 200]);
    expect(await said(sum(ME))).toEqual([429, expect.stringMatching(/2 runs a day, and you have used them\. Try again in about 2[34] hours\./)]);
    expect(await status(sum('203.0.113.8'))).toBe(200);
  });

  it('counts a set of tests and a draft as one run each', async () => {
    const cases = Array.from({ length: 10 }, () => ({ input: '1 + 1', expect: '2' }));
    expect((await evals(ask({ flow: flowOf('quote'), cases }, ME))).status).toBe(200);
    expect((await draft(ask({ description: 'Sort my mail for me', model: 'demo' }, ME))).status).toBe(200);
    expect(await said(evals(ask({ flow: flowOf('quote'), cases }, ME)))).toEqual([429, expect.stringContaining('2 runs a day')]);
    expect((await draft(ask({ description: 'Sort my mail for me', model: 'demo' }, ME))).status).toBe(429);
  });

  it('takes at most 10 tests at a time', async () => {
    const cases = Array.from({ length: 11 }, () => ({ input: '1 + 1', expect: '2' }));
    expect(await said(evals(ask({ flow: flowOf('quote'), cases }, ME)))).toEqual([400, expect.stringContaining('up to 10 tests')]);
  });

  it('does not use up a run for a mistake that can be seen beforehand', async () => {
    const real = withAgent({ model: 'openai/gpt-5' });
    const web = withAgent({ tools: ['read_page'] });
    for (const flow of [real, web]) expect((await run(ask({ flow, input: 'x' }, ME))).status).toBe(400);
    expect((await evals(ask({ flow: real, cases: [{ input: '1', expect: '1' }] }, ME))).status).toBe(400);
    expect((await draft(ask({ description: 'Sort my mail for me', model: 'openai/gpt-5' }, ME))).status).toBe(400);
    expect((await (await store.db()).execute('SELECT * FROM visits')).rows).toHaveLength(0);
  });

  it('says how long the wait is, and gives the runs back after 24 hours', async () => {
    await fillUp(2, me(), 20);
    expect(await said(sum(ME))).toEqual([429, expect.stringMatching(/about [34] hours\./)]);
    await (await store.db()).execute('DELETE FROM visits');
    forget();
    await fillUp(2, me(), 24);
    expect(await status(sum(ME))).toBe(200);
  });

  it('cannot be passed by sending many runs at the same moment', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => sum(ME)));
    await Promise.all(all.map(r => r.text()));
    expect(all.filter(r => r.status === 200)).toHaveLength(2);
  });

  it('answers a visitor who keeps trying without asking the database', async () => {
    await fillUp(2, me());
    expect((await sum(ME)).status).toBe(429);
    const spy = vi.spyOn(await store.db(), 'execute');
    for (let i = 0; i < 20; i++) expect((await sum(ME)).status).toBe(429);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('stops everyone when the whole site is used up, and refused tries do not count', async () => {
    await fillUp(59, 'someone-else');
    await fillUp(2, me());
    // The site total is now over 60 with this visitor, so nobody gets in.
    expect(await said(sum('203.0.113.9'))).toEqual([429, expect.stringContaining('all the runs it can for today')]);
    await (await store.db()).execute("DELETE FROM visits WHERE who != 'someone-else'");
    forget();
    expect(await status(sum('203.0.113.9'))).toBe(200);
    expect(await said(sum('203.0.113.10'))).toEqual([429, expect.stringContaining('all the runs it can for today')]);
  });

  it('refuses to run when the database cannot count', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi.spyOn(await store.db(), 'execute').mockRejectedValue(new Error('quota used up'));
    expect((await sum(ME)).status).toBe(500);
    spy.mockRestore();
    log.mockRestore();
  });

  it('still takes the answer to an approval from a visitor with no runs left', async () => {
    const flow = flowOf('support');
    const first = await outcome(await run(ask({ flow, input: refund }, ME)));
    await fillUp(2, me(), 1);
    const answer = () => run(ask({ flow, answer: { runId: first.runId, node: first.waitingFor, approved: true } }, ME));
    expect(await outcome(await answer())).toMatchObject({ status: 'done', output: expect.stringContaining('charged twice') });
    await fillUp(5, me(), 1, 'answer');
    expect(await said(answer())).toEqual([429, expect.stringContaining('6 answers a day')]);
  });

  it('treats one IPv6 home as one visitor and saves no address', async () => {
    expect(limits.network('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2');
    expect(limits.network('2001:0db8:0001:0002:ffff:1:2:3')).toBe('2001:db8:1:2');
    expect(limits.network('2001:db8::1')).toBe('2001:db8:0:0');
    expect(limits.network('::ffff:203.0.113.7')).toBe('203.0.113.7');
    // What a visitor adds in front is ignored. The last entry is the one the proxy wrote.
    expect(me('1.1.1.1, 203.0.113.7')).toBe(me());
    await (await run(ask({ flow: flowOf('quote'), input: '1 + 1' }, ME))).text();
    const { rows } = await (await store.db()).execute('SELECT * FROM visits');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('203.0');
  });
});

describe('saved runs', () => {
  const clean = (secret = 'cron-test') => cleanup(new Request('http://site.test/api/cleanup', { headers: { authorization: `Bearer ${secret}` } }));

  it('deletes them after 24 hours and keeps the younger ones', async () => {
    await age('%', 0);
    const flow = flowOf('support');
    const [old, young] = [await outcome(await run(ask({ flow, input: refund }))), await outcome(await run(ask({ flow, input: refund })))];
    await clean();
    await age(old.runId, 24.1);
    await age(young.runId, 23.9);
    await fillUp(5, 'yesterday', 24);
    const before = await saved();
    expect(await (await clean()).json()).toEqual({ deleted: 1 });
    expect(await saved()).toBe(before - 1);
    const client = await store.db();
    expect((await client.execute({ sql: 'SELECT 1 FROM mastra_workflow_run_owners WHERE runId = ?', args: [old.runId] })).rows).toHaveLength(0);
    expect((await client.execute("SELECT 1 FROM visits WHERE who = 'yesterday'")).rows).toHaveLength(0);
    const answer = (r: { runId: string; waitingFor: string }) => run(ask({ flow, answer: { runId: r.runId, node: r.waitingFor, approved: true } }));
    expect((await outcome(await answer(young))).status).toBe('done');
    expect((await outcome(await answer(old))).error).toContain('more than 24 hours old');
  });

  it('refuses an answer after 24 hours even if the cleanup has not run yet', async () => {
    const flow = flowOf('support');
    const first = await outcome(await run(ask({ flow, input: refund })));
    await age(first.runId, 24.1);
    const late = await outcome(await run(ask({ flow, answer: { runId: first.runId, node: first.waitingFor, approved: true } })));
    expect(late).toMatchObject({ status: 'failed', error: expect.stringContaining('more than 24 hours old') });
  });

  it('lets only the timer start the cleanup', async () => {
    expect((await clean('wrong')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await clean('')).status).toBe(401);
    vi.unstubAllEnvs();
  });

  it('saves nothing for a test', async () => {
    const before = await saved();
    const r = await evals(ask({ flow: flowOf('support'), cases: [{ input: refund, expect: 'charged twice' }] }));
    expect((await r.json()).rows[0].pass).toBe(true);
    expect(await saved()).toBe(before);
  });
});

describe('misuse', () => {
  it('refuses requests that another website makes through a visitor', async () => {
    const body = { flow: flowOf('quote'), input: '1 + 1' };
    for (const h of [{ 'content-type': 'text/plain' }, { 'content-type': 'application/x-www-form-urlencoded' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }] as Record<string, string>[])
      for (const route of [run, evals, draft, publishRoute]) expect((await route(ask(body, ME, h))).status).toBe(403);
    expect((await (await store.db()).execute('SELECT * FROM visits')).rows).toHaveLength(0);
    expect(await status(run(ask(body, ME, { 'sec-fetch-site': 'same-origin' })))).toBe(200);
  });

  it('cannot be frozen with a long row of digits', async () => {
    const { demoReply } = await import('../lib/models');
    for (const text of ['1'.repeat(20_000), '1,'.repeat(10_000), '1 '.repeat(10_000), '1+'.repeat(10_000), '1(+'.repeat(6_000)]) {
      const began = performance.now();
      demoReply('Add it up.', text, ['calculator']);
      expect(performance.now() - began).toBeLessThan(25);
    }
  });

  it('stops a run when its time is up or the visitor leaves', async () => {
    const { runFlow } = await import('../lib/engine');
    const r = await runFlow(flowOf('quote'), '1 + 1', { signal: AbortSignal.abort() });
    expect(r).toMatchObject({ status: 'failed', error: expect.stringContaining('longer than 60 seconds') });
  });

  it('fills in only names that exist', async () => {
    const { fill } = await import('../lib/flow');
    expect(fill('{{constructor}} {{input}}', { input: 'x' })).toBe('{{constructor}} x');
  });

  it('stops text blocks that keep multiplying the text', async () => {
    const at = { x: 0, y: 0 };
    const flow: Flow = {
      name: 'Bomb',
      nodes: [
        { id: 'start', name: 'In', kind: 'start', ...at },
        ...[1, 2, 3, 4, 5].map(i => ({ id: `t${i}`, name: `T${i}`, kind: 'text' as const, template: '{{input}}'.repeat(400), ...at })),
        { id: 'done', name: 'Out', kind: 'end', ...at },
      ],
      edges: ['start', 't1', 't2', 't3', 't4', 't5'].map((from, i, all) => ({ id: `e${i}`, from, to: all[i + 1] ?? 'done' })),
    };
    expect((await outcome(await run(ask({ flow, input: 'boom boom' })))).error).toContain('too long for one block');
  });

  it('hides what went wrong inside the server', async () => {
    const { reason } = await import('../lib/http');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(reason(new Error('connect libsql://secret-db.turso.io'))).toBe('Something broke on the server. Try again in a minute.');
    log.mockClear();
    expect(reason(Object.assign(new Error('Wrong API key for: my private message'), { statusCode: 401 }))).toContain('Wrong API key');
    expect(JSON.stringify(log.mock.calls)).not.toContain('my private message');
    log.mockRestore();
  });
});
