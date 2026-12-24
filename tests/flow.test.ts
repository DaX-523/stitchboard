import { describe, expect, it } from 'vitest';
import { fill, flowSchema, passes, planLevels, type Flow } from '../lib/flow';
import { TEMPLATES } from '../lib/templates';
import { calculate, isPrivateAddress, readPage } from '../lib/tools';

const quote = () => structuredClone(TEMPLATES[2].flow) as Flow;

describe('checking a flow', () => {
  it.each(TEMPLATES.map(t => [t.key, t.flow] as const))('accepts the %s template', (_k, flow) => {
    expect(() => planLevels(flowSchema.parse(flow))).not.toThrow();
  });
  it('puts blocks that can run together in one level', () => {
    expect(planLevels(TEMPLATES[1].flow).map(l => l.length)).toEqual([1, 3, 1, 1]);
  });
  it('finds loops', () => {
    const f = quote();
    f.edges.push({ id: 'x', from: 'quote', to: 'pricer' });
    expect(() => planLevels(f)).toThrow('loop');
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
    expect([passes('contains', 'Billing.', 'billing'), passes('equals', ' YES ', 'yes'), passes('not_contains', 'a', 'a')]).toEqual([true, true, false]);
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
