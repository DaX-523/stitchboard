import { z } from 'zod';

export const TOOL_IDS = ['calculator', 'read_page', 'current_time'] as const;
export const OPS = ['contains', 'not_contains', 'equals'] as const;

const base = { id: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/), name: z.string().min(1).max(60), x: z.number(), y: z.number() };

export const nodeSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('start') }),
  z.object({
    ...base,
    kind: z.literal('agent'),
    model: z.string().max(120),
    instructions: z.string().max(6000),
    prompt: z.string().max(4000).default('{{input}}'),
    tools: z.array(z.enum(TOOL_IDS)).default([]),
  }),
  z.object({ ...base, kind: z.literal('check'), op: z.enum(OPS), value: z.string().max(200) }),
  z.object({ ...base, kind: z.literal('approval'), question: z.string().max(300) }),
  z.object({ ...base, kind: z.literal('text'), template: z.string().max(4000) }),
  z.object({ ...base, kind: z.literal('end') }),
]);

export const edgeSchema = z.object({
  id: z.string().max(120),
  from: z.string(),
  to: z.string(),
  /** Set on edges that leave a check or an approval. */
  branch: z.enum(['yes', 'no']).optional(),
});

export const flowSchema = z.object({
  name: z.string().min(1).max(80),
  nodes: z.array(nodeSchema).min(2).max(30),
  edges: z.array(edgeSchema).max(80),
});

export type FlowNode = z.infer<typeof nodeSchema>;
export type FlowEdge = z.infer<typeof edgeSchema>;
export type Flow = z.infer<typeof flowSchema>;
export type NodeKind = FlowNode['kind'];

export class FlowError extends Error {}

/** Checks the graph and returns its nodes grouped by depth. Nodes in one level can run at the same time. */
export function planLevels(flow: Flow): FlowNode[][] {
  const byId = new Map(flow.nodes.map(n => [n.id, n]));
  if (byId.size !== flow.nodes.length) throw new FlowError('Two blocks share the same id.');
  const starts = flow.nodes.filter(n => n.kind === 'start');
  if (starts.length !== 1) throw new FlowError('A flow needs exactly one Start block.');
  if (!flow.nodes.some(n => n.kind === 'end')) throw new FlowError('Add an End block so the flow has a result.');

  const incoming = new Map<string, FlowEdge[]>(flow.nodes.map(n => [n.id, []]));
  for (const e of flow.edges) {
    const from = byId.get(e.from);
    if (!from || !byId.has(e.to)) throw new FlowError('A wire points to a block that no longer exists.');
    const branches = from.kind === 'check' || from.kind === 'approval';
    if (branches && !e.branch) throw new FlowError(`Wires leaving "${from.name}" must start from Yes or No.`);
    incoming.get(e.to)!.push(e);
  }
  for (const n of flow.nodes) {
    if (n.kind === 'start' && incoming.get(n.id)!.length) throw new FlowError('Nothing can be wired into Start.');
    if (n.kind !== 'start' && !incoming.get(n.id)!.length) throw new FlowError(`"${n.name}" is not wired to anything.`);
  }

  const depth = new Map<string, number>([[starts[0].id, 0]]);
  let left = flow.nodes.filter(n => n.kind !== 'start');
  while (left.length) {
    const ready = left.filter(n => incoming.get(n.id)!.every(e => depth.has(e.from)));
    if (!ready.length) throw new FlowError('The wires form a loop. Remove one so the flow can finish.');
    for (const n of ready) depth.set(n.id, 1 + Math.max(...incoming.get(n.id)!.map(e => depth.get(e.from)!)));
    left = left.filter(n => !depth.has(n.id));
  }
  const levels: FlowNode[][] = [];
  for (const n of flow.nodes) (levels[depth.get(n.id)!] ??= []).push(n);
  return levels;
}

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (whole, key) => values[key] ?? whole);

export function passes(op: (typeof OPS)[number], text: string, value: string) {
  const a = text.trim().toLowerCase();
  const b = value.trim().toLowerCase();
  if (op === 'equals') return a === b;
  return op === 'contains' ? a.includes(b) : !a.includes(b);
}
