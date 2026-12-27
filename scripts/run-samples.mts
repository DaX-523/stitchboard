/**
 * Runs every test of the three sample flows on the real model and writes the results:
 *   docs/results.json   everything, including each answer
 *   docs/RESULTS.md     the same numbers as tables
 * No number in those files is typed by hand. Run it with: npm run samples
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunEvent } from '../lib/engine';

try { process.loadEnvFile('.env'); } catch {}
const key = process.env.OPENROUTER_API_KEY;
if (!key) throw new Error('Put OPENROUTER_API_KEY in .env first.');
process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'sb-samples-')), 'runs.db')}`;

const MAX_USD = Number(process.env.MAX_USD ?? 1);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const AT_ONCE = 10;
const model = process.argv[2];

// OpenRouter puts the price of each call in its answer. The key's running total lags behind, so the prices are added up here.
const prices: Promise<number | null>[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const res = await realFetch(input, init);
  const url = input instanceof Request ? input.url : String(input);
  if (url.startsWith('https://openrouter.ai/') && url.endsWith('/chat/completions') && res.ok) {
    prices.push(res.clone().text().then(t => { const m = [...t.matchAll(/"cost":\s*([\d.eE-]+)/g)].at(-1); return m ? Number(m[1]) : null; }, () => null));
  }
  return res;
};

const { runFlow } = await import('../lib/engine');
const { passes } = await import('../lib/flow');
const { SAMPLES, SAMPLE_MODEL } = await import('../lib/samples');

/** What this key has spent so far, as counted by OpenRouter. */
const spent = async () => {
  const res = await realFetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status} for the key check.`);
  return ((await res.json()) as { data: { usage: number } }).data.usage;
};
const before = await spent();
if (before >= MAX_USD) throw new Error(`This key has already spent $${before}. The limit is $${MAX_USD}.`);

const jobs = SAMPLES.flatMap(s => s.cases.flatMap((c, i) => Array.from({ length: ROUNDS }, (_, round) => ({ s, c, i, round }))));
type Row = { flow: string; test: number; round: number; pass: boolean; ms: number; tokens: number; toolCalls: string[]; expect: string; input: string; output: string };
const rows: Row[] = [];
let next = 0;
let dropped = 0;
const began = Date.now();
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (next < jobs.length) {
    const { s, c, i, round } = jobs[next++];
    const flow = structuredClone(s.flow);
    if (model) for (const n of flow.nodes) if (n.kind === 'agent') n.model = model;
    let events: RunEvent[] = [];
    let t = Date.now();
    const go = () => runFlow(flow, c.input, { apiKey: key, answerAll: 'yes', onEvent: e => events.push(e) });
    let r = await go();
    // A dropped connection says nothing about the flow, so that run is done again. Wrong answers never are.
    for (let left = 2; left && r.status === 'failed' && /cannot connect|fetch failed|ECONN|socket|terminated|rate-limited/i.test(r.error ?? ''); left--) {
      dropped++;
      events = [];
      t = Date.now();
      r = await go();
    }
    const done = events.filter(e => e.type === 'finished');
    const output = (r.output ?? r.error ?? '').replaceAll(key, '[key]');
    rows.push({
      flow: s.flow.name, test: i + 1, round: round + 1, pass: r.status === 'done' && passes('contains', output, c.expect), ms: Date.now() - t,
      tokens: done.reduce((sum, e) => sum + (e.tokens ?? 0), 0), toolCalls: done.flatMap(e => e.toolCalls ?? []), expect: c.expect, input: c.input, output,
    });
  }
}));
const wall = Date.now() - began;
const paid = await Promise.all(prices);
const cost = paid.reduce<number>((sum, p) => sum + (p ?? 0), 0);
const unpriced = paid.filter(p => p === null).length;

const order = SAMPLES.map(s => s.flow.name);
rows.sort((a, b) => order.indexOf(a.flow) - order.indexOf(b.flow) || a.test - b.test || a.round - b.round);
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const summary = order.map(name => {
  const mine = rows.filter(r => r.flow === name);
  const tests = [...new Set(mine.map(r => r.test))].map(t => mine.filter(r => r.test === t));
  return {
    flow: name, tests: tests.length, runs: mine.length, passedRuns: mine.filter(r => r.pass).length, testsPassedEveryTime: tests.filter(t => t.every(r => r.pass)).length,
    middleMs: middle(mine.map(r => r.ms)), slowestMs: Math.max(...mine.map(r => r.ms)), tokensPerRun: Math.round(mine.reduce((s, r) => s + r.tokens, 0) / mine.length), toolCalls: mine.reduce((s, r) => s + r.toolCalls.length, 0),
  };
});
const report = { when: new Date().toISOString(), model: model ?? SAMPLE_MODEL, rounds: ROUNDS, runsRepeatedAfterLostConnection: dropped, modelCalls: paid.length, callsWithoutPrice: unpriced, costUsd: Number(cost.toFixed(6)), wallMs: wall, summary, rows };
const file = model ? `results-${model.replace(/[^\w.-]+/g, '_')}` : 'results';
if (process.env.OUT !== 'none') {
  writeFileSync(`docs/${file}.json`, `${JSON.stringify(report, null, 1)}\n`);
  if (!model) writeFileSync('docs/RESULTS.md', markdown());
}
for (const s of summary) console.log(`${s.flow}: ${s.passedRuns} of ${s.runs} runs passed, ${s.testsPassedEveryTime} of ${s.tests} tests passed every time, middle ${s.middleMs} ms`);
for (const r of rows.filter(x => !x.pass)) console.log(`  FAILED ${r.flow} #${r.test} round ${r.round}: wanted "${r.expect}", got "${r.output.replace(/\s+/g, ' ').slice(0, 200)}"`);
console.log(`Cost $${report.costUsd} for ${paid.length} model calls${unpriced ? ` (${unpriced} came without a price)` : ''}, ${Math.round(wall / 1000)} s.`);
process.exit(0);

function markdown() {
  const cell = (s: string) => s.replace(/\s+/g, ' ').replaceAll('|', '\\|');
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return `# Sample flow results

Written by \`npm run samples\`. Do not edit by hand. The full answers are in [results.json](results.json).

- Model: \`${report.model}\`
- Date: ${report.when.slice(0, 10)}
- Each test ran ${ROUNDS} times. Approvals were answered Yes.${dropped ? ` ${dropped} runs were repeated because the connection dropped.` : ''}
- Cost of this whole run: $${report.costUsd.toFixed(4)} for ${report.modelCalls} model calls, added up from the price OpenRouter puts on each call${report.callsWithoutPrice ? `. ${report.callsWithoutPrice} calls came without a price, so the real cost is a little higher` : ''}

| Flow | Runs passed | Tests that passed every time | Middle run | Slowest run | Tokens per run | Tool calls |
|---|---|---|---|---|---|---|
${summary.map(s => `| ${s.flow} | ${s.passedRuns} of ${s.runs} | ${s.testsPassedEveryTime} of ${s.tests} | ${sec(s.middleMs)} | ${sec(s.slowestMs)} | ${s.tokensPerRun} | ${s.toolCalls} |`).join('\n')}

A test passes when the final answer contains the expected text. That checks the decision (which team, which total, which problem), not how well the text is written.
${order.map(name => `
## ${name}

| # | Message | Answer must contain | Passed |
|---|---|---|---|
${[...new Map(rows.filter(r => r.flow === name).map(r => [r.test, r])).values()].map(r => `| ${r.test} | ${cell(r.input)} | ${cell(r.expect)} | ${rows.filter(x => x.flow === name && x.test === r.test && x.pass).length} of ${ROUNDS} |`).join('\n')}
`).join('')}`;
}
