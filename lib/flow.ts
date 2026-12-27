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

/** Places blocks left to right by depth. */
export function layout(flow: Flow): Flow {
  const levels = planLevels(flow);
  const tallest = Math.max(...levels.map(l => l.length));
  levels.forEach((level, col) =>
    level.forEach((n, row) => {
      n.x = col * 260;
      n.y = (row + (tallest - level.length) / 2) * 170;
    }),
  );
  return flow;
}

/** True when a wire between two blocks would not make a loop or lead back into Start. */
export function canWire(flow: Flow, from: string, to: string): boolean {
  const target = flow.nodes.find(n => n.id === to);
  if (!target || from === to || target.kind === 'start' || flow.nodes.find(n => n.id === from)?.kind === 'end') return false;
  const ahead = new Set([to]);
  for (const id of ahead) for (const e of flow.edges) if (e.from === id) ahead.add(e.to);
  return !ahead.has(from);
}

export type Branch = 'yes' | 'no' | undefined;

/** The ways out of a block. */
export const exitsOf = (n: FlowNode): Branch[] => (n.kind === 'end' ? [] : n.kind === 'check' || n.kind === 'approval' ? ['yes', 'no'] : [undefined]);

export const makeEdge = (from: string, to: string, branch: Branch): FlowEdge => ({ id: `${from}-${branch ?? 'out'}-${to}`, from, to, ...(branch ? { branch } : {}) });

/** The blocks whose words come out of this one. A check and an approval pass on what they were given. */
export function speakers(flow: Flow, id: string, seen = new Set<string>()): FlowNode[] {
  const node = flow.nodes.find(n => n.id === id);
  if (!node || seen.has(id)) return [];
  seen.add(id);
  if (node.kind !== 'check' && node.kind !== 'approval') return [node];
  return flow.edges.filter(e => e.to === id).flatMap(e => speakers(flow, e.from, seen));
}

/** Adds a block after another one and joins it up. A wire that led only to End is opened to let the block in. */
export function insertAfter(flow: Flow, after: string | null, block: FlowNode): Flow {
  const kind = (id: string) => flow.nodes.find(n => n.id === id)?.kind;
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 230 && Math.abs(a.y - b.y) < 130;
  const from = flow.nodes.find(n => n.id === after);
  const exits = from ? exitsOf(from) : [];
  const out = (b: Branch) => flow.edges.filter(e => e.from === after && e.branch === b);
  const open = exits.filter(b => (block.kind === 'end' ? !out(b).length : out(b).every(e => kind(e.to) === 'end')));
  // With every exit in use, a second block can still run side by side with the first. After Yes and No that would be a guess.
  const slots = open.length ? open : exits.length === 1 ? exits : [];

  let nodes = flow.nodes;
  let edges = flow.edges;
  let at = { x: Math.round(nodes.reduce((sum, b) => sum + b.x, 0) / nodes.length), y: Math.max(...nodes.map(b => b.y)) + 170 };
  if (from && slots.length) {
    const branch = slots[0];
    const now = out(branch);
    edges = [...edges, makeEdge(from.id, block.id, branch)];
    at = { x: from.x + 260, y: from.y + (branch === 'no' ? 170 : 0) };
    if (block.kind !== 'end') {
      const moved = open.length ? now : [];
      const twin = open.length ? [] : flow.edges.filter(e => e.from === now[0].to && !e.branch);
      const end = flow.nodes.find(n => n.kind === 'end');
      const next = new Set(moved.length ? moved.map(e => e.to) : twin.length ? twin.map(e => e.to) : end ? [end.id] : []);
      edges = [...edges.filter(e => !moved.includes(e)), ...[...next].map(to => makeEdge(block.id, to, exitsOf(block)[0]))];
      nodes = nodes.map(b => (next.has(b.id) && b.x < at.x + 260 ? { ...b, x: at.x + 260 } : b));
    }
    while (nodes.some(b => near(b, at))) at = { ...at, y: at.y + 170 };
  }
  return { ...flow, nodes: [...nodes, { ...block, ...at }], edges };
}

/** Reads a saved drawing. A name that was left empty is filled in, so half-finished work is not thrown away. */
export function reopen(raw: unknown): Flow {
  const f = raw as Flow;
  return flowSchema.parse({ ...f, name: f.name || 'My flow', nodes: f.nodes.map(n => ({ ...n, name: n.name || n.kind[0].toUpperCase() + n.kind.slice(1) })) });
}

/** The message for an agent that is not first. Without {{start}} it would see only the words of the block before it. */
export const WITH_FIRST = 'First message:\n{{start}}\n\nFrom the step before:\n{{input}}';

/** Finds {{names}} in a template. */
export const NAMES = /\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g;

export const fill = (template: string, values: Record<string, string>) => template.replace(NAMES, (whole, key) => values[key] ?? whole);

/** Compares without caring about case, or about how spaces and line breaks fall. */
export function passes(op: (typeof OPS)[number], text: string, value: string) {
  const a = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const b = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (op === 'equals') return a === b;
  return op === 'contains' ? a.includes(b) : !a.includes(b);
}
