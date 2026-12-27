/** What a flow asked when it stopped, kept so the person can be shown the real words and not the model's version of them. */
export type Asked = { question?: string; text?: string };

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Decides what happens to a call that answers an approval, before it leaves OpenClaw. */
export function guard(params: Record<string, unknown>, asked: Map<string, Asked>) {
  const { flow, runId, approved } = params;
  // A no only stops things, so it needs no second question.
  if (approved === false) return;
  // Models sometimes call a tool half empty first. Turn that down without bothering the person.
  if (approved !== true || typeof flow !== 'string' || typeof runId !== 'string') return { block: true, blockReason: 'Call it again with flow, runId and approved.' };
  const seen = asked.get(runId);
  return {
    requireApproval: {
      title: cut(`${flow}: ${seen?.question ?? 'answer Yes to the waiting flow?'}`, 80),
      description: cut(seen ? `The agent wants to answer Yes for you. The flow is asking about this text:\n${seen.text ?? ''}` : `The agent wants to answer Yes for you on run ${runId}. OpenClaw has restarted since the flow asked, so its text cannot be shown here.`, 500),
      severity: 'warning' as const,
      allowedDecisions: ['allow-once' as const, 'deny' as const],
      timeoutMs: 300_000,
    },
  };
}
