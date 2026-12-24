import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toFlow } from '../lib/draft';
import { exportCode } from '../lib/export';
import { TEMPLATES } from '../lib/templates';

const dir = '.export-check';
beforeAll(() => mkdirSync(dir, { recursive: true }));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('exported code', () => {
  it('type-checks for every template', () => {
    for (const t of TEMPLATES) writeFileSync(`${dir}/${t.key}.ts`, exportCode(t.flow));
    writeFileSync(`${dir}/tsconfig.json`, JSON.stringify({ extends: '../tsconfig.json', compilerOptions: { incremental: false }, include: ['*.ts'], exclude: [] }));
    execFileSync('npx', ['tsc', '--noEmit', '-p', dir], { stdio: 'pipe' });
  }, 120_000);

  it('runs on its own when the flow has no agents', async () => {
    const flow = {
      name: 'Greeter "x"',
      nodes: [
        { id: 'start', name: 'In', kind: 'start' as const, x: 0, y: 0 },
        { id: 'is_vip', name: 'VIP?', kind: 'check' as const, op: 'contains' as const, value: 'vip', x: 0, y: 0 },
        { id: 'warm', name: 'Warm', kind: 'text' as const, template: 'Welcome back! ({{start}})', x: 0, y: 0 },
        { id: 'plain', name: 'Plain', kind: 'text' as const, template: 'Hello.', x: 0, y: 0 },
        { id: 'done', name: 'Out', kind: 'end' as const, x: 0, y: 0 },
      ],
      edges: [
        { id: '1', from: 'start', to: 'is_vip' },
        { id: '2', from: 'is_vip', to: 'warm', branch: 'yes' as const },
        { id: '3', from: 'is_vip', to: 'plain', branch: 'no' as const },
        { id: '4', from: 'warm', to: 'done' },
        { id: '5', from: 'plain', to: 'done' },
      ],
    };
    writeFileSync(`${dir}/greeter.ts`, exportCode(flow));
    const { workflow } = await import(/* @vite-ignore */ `${process.cwd()}/${dir}/greeter.ts`);
    const run = await workflow.createRun();
    const r = await run.start({ inputData: { input: 'I am a VIP' } });
    expect(r.steps.done.output.text).toBe('Welcome back! (I am a VIP)');
  });
});

describe('turning a model plan into a flow', () => {
  const b = (id: string, kind: any, detail = '') => ({ id, name: id, kind, detail, uses_calculator: false, reads_web: false });
  it('builds and places the blocks', () => {
    const f = toFlow(
      { name: 'T', blocks: [b('start', 'start'), b('w', 'agent', 'Write'), b('ok', 'approval', 'Send?'), b('end', 'end')], wires: [{ from: 'start', to: 'w', branch: 'none' }, { from: 'w', to: 'ok', branch: 'none' }, { from: 'ok', to: 'end', branch: 'yes' }] },
      'openai/gpt-5.4-mini',
    );
    expect(f.nodes.map(n => n.x)).toEqual([0, 260, 520, 780]);
  });
  it('rejects a plan with a loose block', () => {
    expect(() => toFlow({ name: 'T', blocks: [b('start', 'start'), b('w', 'agent', 'x'), b('end', 'end')], wires: [{ from: 'start', to: 'end', branch: 'none' }] }, 'demo')).toThrow('not wired');
  });
});
