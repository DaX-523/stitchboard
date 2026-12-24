import { Agent } from '@mastra/core/agent';
import { Mastra } from '@mastra/core/mastra';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { FlowError, fill, passes, planLevels, type Flow, type FlowNode } from './flow';
import { resolveModel } from './models';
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
  waitingFor?: string;
  error?: string;
};

export type RunOptions = {
  apiKey?: string;
  onEvent?: (e: RunEvent) => void;
  /** Answer every approval without stopping. Used by tests. */
  autoApprove?: boolean;
  /** Keeps runs of one published flow apart from every other flow. */
  scope?: string;
};

const resultSchema = z.object({
  status: z.enum(['done', 'skipped']),
  text: z.string(),
  branch: z.enum(['yes', 'no']).optional(),
});

/** Turns the drawn flow into a Mastra workflow: one step per block, one parallel group per level. */
export function compile(flow: Flow, opts: RunOptions = {}) {
  const levels = planLevels(flow);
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
          switch (node.kind) {
            case 'end':
              return finish({ status: 'done', text: input });
            case 'text':
              return finish({ status: 'done', text: fill(node.template, values) });
            case 'check':
              return finish({ status: 'done', text: input, branch: passes(node.op, input, node.value) ? 'yes' : 'no' });
            case 'approval': {
              if (opts.autoApprove) return finish({ status: 'done', text: input, branch: 'yes' });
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
              const reply = await agent.generate(fill(node.prompt, values), { maxSteps: 5 });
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
          const message = err instanceof Error ? err.message : String(err);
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
  });
  for (const level of levels) builder = level.length === 1 ? builder.then(toStep(level[0])) : builder.parallel(level.map(toStep));
  const workflow = builder.commit();
  return new Mastra({ workflows: { flow: workflow }, storage: mastraStorage(), logger: false }).getWorkflow('flow');
}

type RawResult = {
  status: string;
  steps: Record<string, { status: string; output?: NodeResult }>;
  error?: unknown;
  suspended?: string[][];
};

function outcome(flow: Flow, runId: string, r: RawResult): RunOutcome {
  if (r.status === 'suspended') return { runId, status: 'waiting', waitingFor: r.suspended?.[0]?.[0] };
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
  if (!saved || saved.status !== 'suspended') throw new FlowError('That run is not waiting for an answer.');
  const run = await workflow.createRun({ runId });
  const result = await run.resume({ ...(opts.node ? { step: opts.node } : {}), resumeData: { approved } });
  return outcome(flow, runId, result as unknown as RawResult);
}

export type EvalCase = { input: string; expect: string };
export type EvalRow = EvalCase & { pass: boolean; output: string; ms: number };

/** Runs every case through the flow. A case passes when the output contains the expected text. */
export async function runEvals(flow: Flow, cases: EvalCase[], opts: RunOptions = {}): Promise<EvalRow[]> {
  const rows: EvalRow[] = [];
  for (const c of cases) {
    const began = Date.now();
    const r = await runFlow(flow, c.input, { ...opts, autoApprove: true });
    const output = r.output ?? r.error ?? '';
    rows.push({ ...c, output, pass: r.status === 'done' && passes('contains', output, c.expect), ms: Date.now() - began });
  }
  return rows;
}
