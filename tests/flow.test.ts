import { describe, expect, it } from 'vitest';
import { canWire, fill, flowSchema, insertAfter, reopen, speakers, type FlowNode, passes, planLevels, type Flow } from '../lib/flow';
import { SAMPLES } from '../lib/samples';
import { TEMPLATES } from '../lib/templates';
import { calculate, isPrivateAddress, readPage } from '../lib/tools';

const quote = () => structuredClone(TEMPLATES[2].flow) as Flow;

describe('checking a flow', () => {
  it.each(TEMPLATES.map(t => [t.key, t.flow] as const))('accepts the %s template', (_k, flow) => {
    expect(() => planLevels(flowSchema.parse(flow))).not.toThrow();
  });
  it.each(SAMPLES.map(s => [s.key, s] as const))('accepts the %s sample, with 10 different tests', (_k, s) => {
    expect(() => planLevels(flowSchema.parse(s.flow))).not.toThrow();
    expect(new Set(s.cases.map(c => c.input)).size).toBe(10);
  });
  it('puts blocks that can run together in one level', () => {
    expect(planLevels(TEMPLATES[1].flow).map(l => l.length)).toEqual([1, 3, 1, 1]);
  });
  it('finds loops', () => {
    const f = quote();
    f.edges.push({ id: 'x', from: 'quote', to: 'pricer' });
    expect(() => planLevels(f)).toThrow('loop');
  });
  it('knows which wires would make a loop', () => {
    const f = quote();
    expect([canWire(f, 'start', 'quote'), canWire(f, 'quote', 'pricer'), canWire(f, 'pricer', 'pricer'), canWire(f, 'pricer', 'start'), canWire(f, 'done', 'quote')]).toEqual([true, false, false, false, false]);
  });
  it('joins new blocks up, so the flow can run after every step', () => {
    const block = (kind: 'agent' | 'check' | 'approval', id: string) => ({ id, name: id, kind, x: 0, y: 0, ...(kind === 'agent' ? { model: 'demo', instructions: '', prompt: '{{input}}', tools: [] } : kind === 'check' ? { op: 'contains', value: 'a' } : { question: 'ok?' }) }) as FlowNode;
    const wires = (f: Flow) => f.edges.map(e => [e.from, e.branch, e.to].filter(Boolean).join(' ')).sort();
    let f: Flow = { name: 'x', nodes: [{ id: 'start', name: 'Start', kind: 'start', x: 0, y: 0 }, { id: 'end_1', name: 'End', kind: 'end', x: 260, y: 0 }], edges: [] };
    const steps: [string, FlowNode, string[]][] = [
      ['start', block('agent', 'sorter'), ['start sorter', 'sorter end_1']],
      ['sorter', block('check', 'which'), ['start sorter', 'sorter which', 'which yes end_1']],
      ['which', block('agent', 'sorry'), ['start sorter', 'sorry end_1', 'sorter which', 'which yes sorry']],
      ['which', block('agent', 'friendly'), ['friendly end_1', 'sorry end_1', 'start sorter', 'sorter which', 'which no friendly', 'which yes sorry']],
      ['sorry', block('approval', 'boss'), ['boss yes end_1', 'friendly end_1', 'sorry boss', 'sorter which', 'start sorter', 'which no friendly', 'which yes sorry']],
    ];
    for (const [after, b, want] of steps) {
      f = insertAfter(f, after, b);
      expect(wires(f)).toEqual([...want].sort());
      expect(() => planLevels(flowSchema.parse(f))).not.toThrow();
      for (const p of f.nodes) for (const q of f.nodes) if (p !== q) expect(Math.abs(p.x - q.x) >= 230 || Math.abs(p.y - q.y) >= 130, `${p.id} covers ${q.id}`).toBe(true);
    }
    expect(speakers(f, 'which').map(n => n.id)).toEqual(['sorter']);
  });
  it('puts a second block side by side with the first, and both lead to the same place', () => {
    const panel = structuredClone(TEMPLATES[1].flow) as Flow;
    const [twin] = panel.edges.filter(e => e.from === 'start');
    const f = insertAfter(panel, 'start', { id: 'extra', name: 'Extra', kind: 'text', template: 'x', x: 0, y: 0 });
    expect(f.edges.some(e => e.from === 'start' && e.to === 'extra')).toBe(true);
    expect(f.edges.filter(e => e.from === 'extra').map(e => e.to)).toEqual(panel.edges.filter(e => e.from === twin.to).map(e => e.to));
  });
  it('leaves a block loose when nothing is selected', () => {
    expect(insertAfter(quote(), null, { id: 'extra', name: 'Extra', kind: 'text', template: 'x', x: 0, y: 0 }).edges).toEqual(quote().edges);
  });
  it('reopens a drawing whose names were left empty', () => {
    const f = quote();
    f.name = '';
    f.nodes[1].name = '';
    expect(reopen(JSON.parse(JSON.stringify(f)))).toMatchObject({ name: 'My flow', nodes: expect.arrayContaining([expect.objectContaining({ id: f.nodes[1].id, name: expect.stringMatching(/^[A-Z]/) })]) });
  });
  it('finds blocks that are not wired', () => {
    const f = quote();
    f.edges = f.edges.filter(e => e.to !== 'quote');
    expect(() => planLevels(f)).toThrow('"Quote" is not wired');
  });
  it('needs a branch on wires that leave a check', () => {
    const f = structuredClone(TEMPLATES[0].flow) as Flow;
    delete f.edges[2].branch;
    expect(() => planLevels(f)).toThrow('Yes or No');
  });
  it('fills templates and leaves unknown names alone', () => {
    expect(fill('{{ start }} and {{nope}}', { start: 'hi' })).toBe('hi and {{nope}}');
  });
  it('compares text without caring about case', () => {
    expect([passes('contains', 'Billing.', 'billing'), passes('equals', ' YES ', 'yes'), passes('not_contains', 'a', 'a'), passes('contains', 'Tone:\nPROBLEM', 'tone: problem')]).toEqual([true, true, false, true]);
  });
});

describe('tools', () => {
  it.each([['(1200 * 18) / 100', 216], ['2 + 3 * 4', 14], ['-(2 - 5)', 3], ['1,200 + 1', 1201]])('works out %s', (e, v) => {
    expect(calculate(e as string)).toBe(v);
  });
  it.each(['process.exit()', '2 +', '(1', '1 / 0', ''])('refuses %j', e => expect(() => calculate(e)).toThrow());
  it.each(['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    'treats %s as private',
    ip => expect(isPrivateAddress(ip)).toBe(true),
  );
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700::1111'])('treats %s as public', ip => expect(isPrivateAddress(ip)).toBe(false));
  it.each(['http://example.com', 'https://127.0.0.1/', 'https://localhost/', 'https://[::1]/', 'file:///etc/passwd'])('will not read %s', async u => {
    await expect(readPage(u)).rejects.toThrow();
  });
});
