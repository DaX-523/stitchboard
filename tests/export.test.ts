import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toFlow } from '../lib/draft';
import { exportCode } from '../lib/export';
import { SAMPLES } from '../lib/samples';
import { TEMPLATES } from '../lib/templates';

const dir = '.export-check';
beforeAll(() => mkdirSync(dir, { recursive: true }));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('exported code', () => {
  it('type-checks for every template', () => {
    for (const t of [...TEMPLATES, ...SAMPLES]) writeFileSync(`${dir}/${t.key}.ts`, exportCode(t.flow));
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
  const b = (id: string, kind: any, detail = '', word = '') => ({ id, name: id, kind, detail, word, uses_calculator: false, reads_web: false });
  it('builds and places the blocks', () => {
    const f = toFlow(
      { name: 'T', blocks: [b('start', 'start'), b('w', 'agent', 'Write'), b('ok', 'approval', 'Send?'), b('end', 'end')], wires: [{ from: 'start', to: 'w', branch: 'none' }, { from: 'w', to: 'ok', branch: 'none' }, { from: 'ok', to: 'end', branch: 'yes' }, { from: 'ok', to: 'end', branch: 'no' }] },
      'openai/gpt-5.4-mini',
    );
    expect(f.nodes.map(n => n.x)).toEqual([0, 260, 520, 780]);
  });
  it('rejects a plan with a loose block', () => {
    expect(() => toFlow({ name: 'T', blocks: [b('start', 'start'), b('w', 'agent', 'x'), b('end', 'end')], wires: [{ from: 'start', to: 'end', branch: 'none' }] }, 'demo')).toThrow('not wired');
  });
  it('repairs untidy ids and stray branches', () => {
    const f = toFlow(
      { name: 'T', blocks: [b('Start', 'start'), b('Cover-Note', 'agent', 'Write'), b('END', 'end')], wires: [{ from: 'start', to: 'cover note', branch: 'yes' }, { from: 'cover_note', to: 'end', branch: 'none' }] },
      'demo',
    );
    expect(f.edges).toMatchObject([{ from: 'start', to: 'cover_note' }, { from: 'cover_note', to: 'end' }]);
    expect(f.edges[0].branch).toBeUndefined();
  });
  it('keeps raw {{names}} out of instructions and questions', () => {
    const w = (from: string, to: string, branch: any = 'none') => ({ from, to, branch });
    const f = toFlow({ name: 'T', blocks: [b('start', 'start'), b('a', 'agent', 'Sum up {{start}}.'), b('ok', 'approval', 'Send it? {{input}}'), b('end', 'end')], wires: [w('start', 'a'), w('a', 'ok'), w('ok', 'end', 'yes'), w('ok', 'end', 'no')] }, 'demo');
    expect(f.nodes[1]).toMatchObject({ instructions: 'Sum up the first message.' });
    expect(f.nodes[2]).toMatchObject({ question: 'Send it?' });
  });
  it('rejects a check or approval with only one way out, and a block that leads nowhere', () => {
    const blocks = [b('start', 'start'), b('ok', 'approval', 'Send?'), b('note', 'text', 'x'), b('end', 'end')];
    const w = (from: string, to: string, branch: any = 'none') => ({ from, to, branch });
    expect(() => toFlow({ name: 'T', blocks, wires: [w('start', 'ok'), w('ok', 'note', 'yes'), w('note', 'end')] }, 'demo')).toThrow('leaves on no');
    expect(() => toFlow({ name: 'T', blocks, wires: [w('start', 'ok'), w('ok', 'end', 'yes'), w('ok', 'note', 'no')] }, 'demo')).toThrow('no wire out');
  });
  it('rejects a check that can never match, and a template that names a block it cannot see', () => {
    const w = (from: string, to: string, branch: any = 'none') => ({ from, to, branch });
    const wires = [w('start', 'a'), w('a', 'c'), w('c', 't', 'yes'), w('c', 'r', 'no'), w('t', 'end'), w('r', 'end')];
    const flow = (word: string, template: string) => ({ name: 'T', blocks: [b('start', 'start'), b('a', 'agent', 'Say OVER or UNDER'), b('c', 'check', '', word), b('t', 'text', template), b('r', 'agent', 'Reply'), b('end', 'end')], wires });
    expect(() => toFlow(flow('Looks for the word OVER in the text', '{{input}}'), 'demo')).toThrow('one word, not a sentence');
    expect(() => toFlow(flow('', '{{input}}'), 'demo')).toThrow('one word, not nothing');
    expect(() => toFlow(flow('OVER', 'Total {{a}}'), 'demo')).toThrow('{{a}}');
    expect(toFlow(flow('OVER', '{{start}} is {{c}}'), 'demo').nodes[2]).toMatchObject({ value: 'OVER' });
  });
  it('shows the first message to agents after a check, and never sends the bare word to a person', () => {
    const w = (from: string, to: string, branch: any = 'none') => ({ from, to, branch });
    const blocks = [b('start', 'start'), b('sort', 'agent', 'One word'), b('c', 'check', '', 'bug'), b('reply', 'agent', 'Reply'), b('note', 'text', '{{start}}'), b('end', 'end')];
    const good = toFlow({ name: 'T', blocks, wires: [w('start', 'sort'), w('sort', 'c'), w('c', 'reply', 'yes'), w('c', 'note', 'no'), w('reply', 'end'), w('note', 'end')] }, 'demo');
    expect(good.nodes.filter(n => n.kind === 'agent').map(n => n.prompt.includes('{{start}}'))).toEqual([false, true]);
    expect(() => toFlow({ name: 'T', blocks, wires: [w('start', 'sort'), w('sort', 'c'), w('c', 'reply', 'yes'), w('c', 'end', 'no'), w('reply', 'note'), w('note', 'end')] }, 'demo')).toThrow('only get the word');
  });
});
