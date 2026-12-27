import { expect, it } from 'vitest';
import { guard } from '../openclaw-plugin/src/guard';

const run = { flow: 'inbox', runId: 'r1' };

it('asks the person before a yes, with the words of the flow', () => {
  const g = guard({ ...run, approved: true }, new Map([['r1', { question: 'Send this refund reply?', text: 'Dear Asha' }]]));
  expect(g?.requireApproval).toMatchObject({ title: 'inbox: Send this refund reply?', description: expect.stringContaining('Dear Asha'), allowedDecisions: ['allow-once', 'deny'] });
});
it('still asks when the run is not known, and says so', () => {
  expect(guard({ ...run, approved: true }, new Map())?.requireApproval?.description).toContain('cannot be shown');
});
it('lets a no through', () => {
  expect(guard({ ...run, approved: false }, new Map())).toBeUndefined();
});
it.each([{}, { approved: true }, { ...run }, { ...run, approved: 'true' }, { ...run, runId: undefined, approved: true }])('turns down a half-empty call without asking: %j', params => {
  expect(guard(params, new Map())).toMatchObject({ block: true });
});
it('keeps the prompt inside the limits of OpenClaw', () => {
  const g = guard({ ...run, approved: true }, new Map([['r1', { question: 'q'.repeat(300), text: 't'.repeat(4000) }]]))!.requireApproval!;
  expect([g.title.length <= 80, g.description.length <= 512]).toEqual([true, true]);
});
