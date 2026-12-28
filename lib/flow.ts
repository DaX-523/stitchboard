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

export const BLOCK_WIDTH = 204;
/** Roughly how tall a block is drawn. */
const tall = (n: FlowNode) => (n.kind === 'start' || n.kind === 'end' ? 50 : 96);
const COLUMN = 260;
const ROW = 170;

/** Points along a wire, on the same curve as the canvas draws. */
function curve(a: FlowNode, b: FlowNode, branch: Branch) {
  const from = { x: a.x + BLOCK_WIDTH, y: a.y + tall(a) * (branch === 'yes' ? 0.34 : branch === 'no' ? 0.74 : 0.5) };
  const to = { x: b.x, y: b.y + tall(b) / 2 };
  return Array.from({ length: 23 }, (_, i) => {
    const t = (i + 1) / 24;
    const s = 3 * t * t - 2 * t * t * t;
    return { x: from.x + (to.x - from.x) * (1.5 * t - 1.5 * t * t + t * t * t), y: from.y + (to.y - from.y) * s };
  });
}

/** Places blocks left to right by depth, then moves a block up or down when a wire of others would run behind it. */
export function layout(flow: Flow): Flow {
  const levels = planLevels(flow);
  const byId = new Map(flow.nodes.map(n => [n.id, n]));
  const middle = new Map<string, number>();
  const pull = (n: FlowNode) => {
    const wires = flow.edges.filter(e => e.to === n.id);
    return wires.reduce((sum, e) => sum + middle.get(e.from)! + (e.branch === 'yes' ? -0.25 : e.branch === 'no' ? 0.25 : 0), 0) / (wires.length || 1);
  };
  const tallest = Math.max(...levels.map(l => l.length));
  levels.forEach((level, col) => {
    // A block sits near the blocks that lead to it, with Yes above No.
    const sorted = col ? level.map(n => ({ n, at: pull(n) })).sort((a, b) => a.at - b.at).map(x => x.n) : level;
    sorted.forEach((n, i) => {
      const row = i + (tallest - level.length) / 2;
      middle.set(n.id, row);
      n.x = col * COLUMN;
      n.y = row * ROW + (96 - tall(n)) / 2;
    });
  });

  const behind = (n: FlowNode, points: { x: number; y: number }[]) =>
    points.some(p => p.x > n.x - 8 && p.x < n.x + BLOCK_WIDTH + 8 && p.y > n.y - 14 && p.y < n.y + tall(n) + 14);
  const trouble = (n: FlowNode) => {
    let bad = 0;
    for (const e of flow.edges) {
      const points = curve(byId.get(e.from)!, byId.get(e.to)!, e.branch);
      if (e.from !== n.id && e.to !== n.id) bad += behind(n, points) ? 1 : 0;
      else for (const other of flow.nodes) if (other.id !== e.from && other.id !== e.to && behind(other, points)) bad++;
    }
    for (const other of flow.nodes) if (other !== n && other.x === n.x && Math.abs(other.y - n.y) < 130) bad += 5;
    return bad;
  };
  for (let round = 0; round < 3; round++) {
    for (const n of flow.nodes) {
      if (!trouble(n)) continue;
      const home = n.y;
      // When both ways are clear, stay on the side of the blocks that lead here.
      const from = flow.edges.filter(e => e.to === n.id).map(e => byId.get(e.from)!.y);
      const beside = from.length ? from.reduce((a, b) => a + b, 0) / from.length : home;
      const best = [0, 85, -85, 170, -170, 255, -255, 340, -340]
        .map(step => ((n.y = home + step), { step, bad: trouble(n), far: Math.abs(n.y - beside) + Math.abs(step) }))
        .reduce((a, b) => (b.bad < a.bad || (b.bad === a.bad && b.far < a.far) ? b : a));
      n.y = home + best.step;
    }
  }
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

/** The side of a check or an approval that a new block most likely belongs on: an empty one, or else one that only leads to End. */
export function likelySide(flow: Flow, node: FlowNode): Branch {
  const out = (b: Branch) => flow.edges.filter(e => e.from === node.id && e.branch === b);
  const toEnd = (b: Branch) => out(b).every(e => flow.nodes.find(n => n.id === e.to)?.kind === 'end');
  // After a check, Yes is written first. After an approval, Yes is often just End and it is No that needs a block.
  const order = exitsOf(node);
  if (node.kind === 'approval') return order.find(b => !out(b).length) ?? order.find(toEnd) ?? order[0];
  return order.find(toEnd) ?? order[0];
}

/** Adds a block after another one, on the given side if it has two, and joins it up. A wire that led only to End is opened to let the block in. */
export function insertAfter(flow: Flow, after: string | null, block: FlowNode, side?: Branch): Flow {
  const kind = (id: string) => flow.nodes.find(n => n.id === id)?.kind;
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 230 && Math.abs(a.y - b.y) < 130;
  const from = flow.nodes.find(n => n.id === after);
  const exits = from ? exitsOf(from) : [];
  const out = (b: Branch) => flow.edges.filter(e => e.from === after && e.branch === b);
  const open = exits.filter(b => (block.kind === 'end' ? !out(b).length : out(b).every(e => kind(e.to) === 'end')));
  // With every exit in use, a second block can still run side by side with the first. After Yes and No that would be a guess.
  const slots = side && exits.includes(side) ? [side] : open.length ? open : exits.length === 1 ? exits : [];
  const free = open.includes(slots[0]);

  let nodes = flow.nodes;
  let edges = flow.edges;
  let at = { x: Math.round(nodes.reduce((sum, b) => sum + b.x, 0) / nodes.length), y: Math.max(...nodes.map(b => b.y)) + 170 };
  if (from && slots.length) {
    const branch = slots[0];
    const now = out(branch);
    edges = [...edges, makeEdge(from.id, block.id, branch)];
    at = { x: from.x + 260, y: from.y + (branch === 'no' ? 170 : 0) };
    if (block.kind !== 'end') {
      const moved = free ? now : [];
      const twin = free ? [] : flow.edges.filter(e => e.from === now[0].to && !e.branch);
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

export const TOO_LONG = 'The text got too long for one block.';

/** Puts the values in. It stops as soon as the result passes the limit, before the text is built. */
export function fill(template: string, values: Record<string, string>, max = Infinity) {
  let size = template.length;
  return template.replace(NAMES, (whole, key) => {
    const value = Object.hasOwn(values, key) ? values[key] : whole;
    if ((size += value.length) > max) throw new FlowError(TOO_LONG);
    return value;
  });
}

/** Compares without caring about case, or about how spaces and line breaks fall. */
export function passes(op: (typeof OPS)[number], text: string, value: string) {
  const a = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const b = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (op === 'equals') return a === b;
  return op === 'contains' ? a.includes(b) : !a.includes(b);
}
