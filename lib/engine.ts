import { Agent } from '@mastra/core/agent';
import { Mastra } from '@mastra/core/mastra';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { FlowError, TOO_LONG, fill, passes, planLevels, type Flow, type FlowNode } from './flow';
import { resolveModel } from './models';
import { KEEP_HOURS, isPublic, maxSeconds, maxText } from './site';
import { mastraStorage } from './store';
import { tools } from './tools';

export type NodeResult = { status: 'done' | 'skipped'; text: string; branch?: 'yes' | 'no' };

export type RunEvent =
  | { type: 'started'; node: string }
  | { type: 'finished'; node: string; result: NodeResult; ms: number; tokens?: number; toolCalls?: string[] }
  | { type: 'waiting'; node: string; question: string; text: string }
  | { type: 'failed'; node?: string; message: string };

export type RunOutcome = {
  runId: string;
  status: 'done' | 'waiting' | 'failed';
  output?: string;
  /** Set while a run waits: the approval block, what it asks, and the text to judge. */
  waitingFor?: string;
  question?: string;
  text?: string;
  error?: string;
};

const tooSlow = () => `This took longer than ${maxSeconds()} seconds, so it was stopped. Try a faster model or fewer blocks.`;

export type RunOptions = {
  apiKey?: string;
  onEvent?: (e: RunEvent) => void;
  /** Answer every approval this way, without stopping. Used by tests. */
  answerAll?: 'yes' | 'no';
  /** Keeps runs of one published flow apart from every other flow. */
  scope?: string;
  /** Stops the run between and inside blocks. */
  signal?: AbortSignal;
};

const resultSchema = z.object({
  status: z.enum(['done', 'skipped']),
  text: z.string(),
  branch: z.enum(['yes', 'no']).optional(),
});

/** Checks the wires and the tools, and returns the blocks grouped by depth. */
function plan(flow: Flow) {
  const levels = planLevels(flow);
  const reader = isPublic() && flow.nodes.find(n => n.kind === 'agent' && n.tools.includes('read_page'));
  if (reader) throw new FlowError(`"${reader.name}" reads web pages, and that tool is off on this demo site. Take the tool off, or paste the text of the page into the message.`);
  return levels;
}

/** Finds what would stop this flow before it starts, so that a mistake does not use up one of the visitor's runs. */
export function check(flow: Flow, apiKey?: string) {
  plan(flow);
  for (const n of flow.nodes) {
    if (n.kind !== 'agent') continue;
    try {
      resolveModel(n.model, apiKey);
    } catch (err) {
      throw new FlowError(`${n.name}: ${(err as Error).message}`);
    }
  }
}

/** Turns the drawn flow into a Mastra workflow: one step per block, one parallel group per level. */
export function compile(flow: Flow, opts: RunOptions = {}) {
  const levels = plan(flow);
  const max = maxText();
  const names = new Map(flow.nodes.map(n => [n.id, n.name]));
  const emit = opts.onEvent ?? (() => {});

  const toStep = (node: FlowNode) =>
    createStep({
      id: node.id,
      inputSchema: z.any(),
      outputSchema: resultSchema,
      resumeSchema: z.object({ approved: z.boolean() }),
      suspendSchema: z.object({ question: z.string(), text: z.string() }),
      execute: async ({ getStepResultAsync, getInitData, resumeData, suspend }) => {
        const began = Date.now();
        const start = (getInitData() as { input: string }).input;
        const values: Record<string, string> = { start };
        const parts: { from: string; text: string }[] = [];
        for (const edge of flow.edges.filter(e => e.to === node.id)) {
          const up = (await getStepResultAsync(edge.from)) as NodeResult | null;
          if (up?.status !== 'done' || (edge.branch && edge.branch !== up.branch)) continue;
          values[edge.from] = up.text;
          parts.push({ from: names.get(edge.from)!, text: up.text });
        }
        const finish = (result: NodeResult, extra: { tokens?: number; toolCalls?: string[] } = {}) => {
          emit({ type: 'finished', node: node.id, result, ms: Date.now() - began, ...extra });
          return result;
        };
        if (node.kind === 'start') return finish({ status: 'done', text: start });
        if (!parts.length) return finish({ status: 'skipped', text: '' });

        const input = parts.length === 1 ? parts[0].text : parts.map(p => `${p.from}:\n${p.text}`).join('\n\n');
        values.input = input;
        if (!resumeData) emit({ type: 'started', node: node.id });

        try {
          if (opts.signal?.aborted) throw new Error(tooSlow());
          if (input.length > max) throw new FlowError(TOO_LONG);
          switch (node.kind) {
            case 'end':
              return finish({ status: 'done', text: input });
            case 'text':
              return finish({ status: 'done', text: fill(node.template, values, max) });
            case 'check':
              return finish({ status: 'done', text: input, branch: passes(node.op, input, node.value) ? 'yes' : 'no' });
            case 'approval': {
              if (opts.answerAll) return finish({ status: 'done', text: input, branch: opts.answerAll });
              if (!resumeData) {
                emit({ type: 'waiting', node: node.id, question: node.question, text: input });
                return await suspend({ question: node.question, text: input });
              }
              return finish({ status: 'done', text: input, branch: resumeData.approved ? 'yes' : 'no' });
            }
            case 'agent': {
              const agent = new Agent({
                id: node.id,
                name: node.name,
                instructions: node.instructions,
                model: resolveModel(node.model, opts.apiKey),
                tools: Object.fromEntries(node.tools.map(t => [t, tools[t]])),
              });
              const reply = await agent.generate(fill(node.prompt, values, max), { maxSteps: 5, abortSignal: opts.signal });
              if (opts.signal?.aborted) throw new Error(tooSlow());
              // Happens when a model spends every step on tools, or its provider cuts it off.
              if (!reply.text.trim()) throw new Error('The model sent back an empty answer. Run it again or pick another model.');
              return finish(
                { status: 'done', text: reply.text },
                {
                  tokens: reply.totalUsage?.totalTokens ?? reply.usage?.totalTokens,
                  toolCalls: (reply.toolCalls ?? []).map(c => c.payload.toolName),
                },
              );
            }
          }
        } catch (err) {
          const message = opts.signal?.aborted ? tooSlow() : err instanceof Error ? err.message : String(err);
          emit({ type: 'failed', node: node.id, message });
          throw new Error(`${node.name}: ${message}`);
        }
      },
    });

  // Each step reads what it needs by block id, so the value passed between levels does not matter.
  let builder: any = createWorkflow({
    id: `stitchboard-${opts.scope ?? 'draft'}`,
    inputSchema: z.object({ input: z.string() }),
    outputSchema: z.any(),
    // A test never stops to wait, so nothing about it has to be saved.
    ...(opts.answerAll ? { options: { shouldPersistSnapshot: () => false } } : {}),
  });
  for (const level of levels) builder = level.length === 1 ? builder.then(toStep(level[0])) : builder.parallel(level.map(toStep));
  const workflow = builder.commit();
  return new Mastra({ workflows: { flow: workflow }, storage: mastraStorage(), logger: false }).getWorkflow('flow');
}

type RawResult = {
  status: string;
  steps: Record<string, { status: string; output?: NodeResult; suspendPayload?: { question?: string; text?: string } }>;
  error?: unknown;
};

/** When several approvals wait together they are asked one at a time, in the order the blocks were added. */
const waitingNode = (flow: Flow, steps: Record<string, { status: string }> = {}) => flow.nodes.find(n => steps[n.id]?.status === 'suspended')?.id;

function outcome(flow: Flow, runId: string, r: RawResult): RunOutcome {
  if (r.status === 'suspended') {
    const node = waitingNode(flow, r.steps) ?? '';
    const asked = r.steps[node]?.suspendPayload;
    return { runId, status: 'waiting', waitingFor: node, question: asked?.question, text: asked?.text };
  }
  if (r.status !== 'success') {
    const e = r.error as { message?: string } | string | undefined;
    return { runId, status: 'failed', error: (typeof e === 'string' ? e : e?.message) ?? 'The run stopped early.' };
  }
  const output = flow.nodes
    .filter(n => n.kind === 'end' && r.steps[n.id]?.output?.status === 'done')
    .map(n => r.steps[n.id].output!.text)
    .join('\n\n');
  return { runId, status: 'done', output };
}

export async function runFlow(flow: Flow, input: string, opts: RunOptions = {}): Promise<RunOutcome> {
  const runId = crypto.randomUUID();
  const run = await compile(flow, opts).createRun({ runId });
  return outcome(flow, runId, (await run.start({ inputData: { input } })) as unknown as RawResult);
}

export async function resumeFlow(flow: Flow, runId: string, approved: boolean, opts: RunOptions & { node?: string } = {}): Promise<RunOutcome> {
  const workflow = compile(flow, opts);
  const saved = await workflow.getWorkflowRunById(runId);
  const expired = isPublic() && saved && Date.now() - new Date(saved.updatedAt).getTime() > KEEP_HOURS * 3_600_000;
  if (!saved || expired || saved.status !== 'suspended')
    throw new FlowError(isPublic() ? `That run is not waiting for an answer. It was answered already, or it is more than ${KEEP_HOURS} hours old. Run the flow again.` : 'That run is not waiting for an answer.');
  const run = await workflow.createRun({ runId });
  const step = opts.node ?? waitingNode(flow, saved.steps as RawResult['steps']);
  const result = await run.resume({ ...(step ? { step } : {}), resumeData: { approved } });
  return outcome(flow, runId, result as unknown as RawResult);
}

/** "refuse" answers every approval in the case with No. Without it they are answered Yes. */
export type EvalCase = { input: string; expect: string; refuse?: boolean };
export type EvalRow = EvalCase & { pass: boolean; output: string; ms: number };

/** Runs every case through the flow, a few at a time. A case passes when the output contains the expected text. */
export async function runEvals(flow: Flow, cases: EvalCase[], opts: RunOptions = {}, atOnce = 5): Promise<EvalRow[]> {
  const rows: EvalRow[] = [];
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      const began = Date.now();
      const r = await runFlow(flow, cases[i].input, { ...opts, answerAll: cases[i].refuse ? 'no' : 'yes' });
      const output = r.output ?? r.error ?? '';
      rows[i] = { ...cases[i], output, pass: r.status === 'done' && passes('contains', output, cases[i].expect), ms: Date.now() - began };
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, cases.length) }, worker));
  return rows;
}
