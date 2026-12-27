import { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import { FlowError, NAMES, WITH_FIRST, flowSchema, layout, planLevels, type Flow } from './flow';
import { resolveModel } from './models';
import { isPublic } from './site';
import { TEMPLATES } from './templates';

const plan = z.object({
  name: z.string(),
  sample: z.string().describe('A message a person would paste in to try this flow, with made-up details. Not a description of the flow.'),
  blocks: z
    .array(
      z.object({
        id: z.string().describe('lowercase letters, digits and _'),
        name: z.string(),
        kind: z.enum(['start', 'agent', 'check', 'approval', 'text', 'end']),
        detail: z.string().describe('agent: its instructions. approval: the question to ask. text: the template. Empty for start, check and end.'),
        word: z.string().describe('check: only the word to look for, such as refund. Never a sentence. Empty for every other kind.'),
        uses_calculator: z.boolean(),
        reads_web: z.boolean(),
      }),
    )
    .max(12),
  wires: z.array(z.object({ from: z.string(), to: z.string(), branch: z.enum(['yes', 'no', 'none']) })),
});

const GUIDE = `You design small agent flows. Use exactly one start and one end block.
Every other block needs at least one wire in and one wire out. Wires never form a loop.
A check only looks for one word in the text it receives, so put an agent before it that is told to reply with one word, and look for that same word.
A check hands on exactly the text it received, which is usually just that one word. So write replies and summaries after the checks, not before them.
Never wire a check straight into an approval or the end block. Put an agent or a text block between them that writes what the person should read.
Wires leaving a check or an approval use branch yes or no. All other wires use none.
Give every check and every approval both a yes wire and a no wire, and lead every path to the end block.
Agents can only write text. No block can send an email or open an app, so do not add an agent that "sends" something: the end block hands the text back.
Use as few blocks as the job needs, usually 3 to 8.
Put an approval before anything that spends money, sends a message or cannot be undone.
In a text block, {{input}} is the text it receives and {{start}} is the first message. {{block_id}} works only for a block wired straight into it. Do not use {{ }} anywhere else.`;

const NO_WEB = '\nNo block can open a web page here, so reads_web is always false. If the job needs a page, the person pastes its text into the first message.';

/** Model answers often name a block "Cover-Note" in one place and "cover_note" in another. This makes both the same id. */
const cleanId = (raw: string) => raw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 31) || 'block';

/** {{names}} are filled in only in messages and text blocks. Anywhere else a person or a model would see the raw braces. */
const plain = (s: string) => s.replace(NAMES, (_all, name: string) => (name === 'start' ? 'the first message' : 'the text you received'));

type Plan = Omit<z.infer<typeof plan>, 'sample'>;

export function toFlow(p: Plan, model: string): Flow {
  const kinds = new Map(p.blocks.map(b => [cleanId(b.id), b.kind]));
  // An agent further down also gets the first message. Otherwise, after a check, all it would see is one word.
  const first = new Set(p.blocks.filter(b => b.kind === 'start').map(b => cleanId(b.id)));
  const prompt = (id: string) => (p.wires.filter(w => cleanId(w.to) === id).every(w => first.has(cleanId(w.from))) ? '{{input}}' : WITH_FIRST);
  const nodes = p.blocks.map(b => {
    const base = { id: cleanId(b.id), name: b.name.slice(0, 60), x: 0, y: 0 };
    if (b.kind === 'agent')
      return { ...base, kind: b.kind, model, instructions: plain(b.detail), prompt: prompt(base.id), tools: [...(b.uses_calculator ? ['calculator'] : []), ...(b.reads_web && !isPublic() ? ['read_page'] : [])] };
    if (b.kind === 'check') return { ...base, kind: b.kind, op: 'contains', value: b.word.trim() };
    if (b.kind === 'approval') return { ...base, kind: b.kind, question: b.detail.replace(NAMES, '').trim().slice(0, 300) || 'Go ahead?' };
    if (b.kind === 'text') return { ...base, kind: b.kind, template: b.detail };
    return { ...base, kind: b.kind };
  });
  const splits = (id: string) => kinds.get(id) === 'check' || kinds.get(id) === 'approval';
  const edges = p.wires.map((w, i) => {
    const from = cleanId(w.from);
    // A branch only means something on a wire that leaves a check or an approval.
    return { id: `e${i}`, from, to: cleanId(w.to), ...(w.branch !== 'none' && splits(from) ? { branch: w.branch } : {}) };
  });
  const flow = flowSchema.parse({ name: p.name.slice(0, 80), nodes, edges });
  planLevels(flow);
  for (const n of flow.nodes) {
    if (n.kind === 'check' && !/^\S+(\s\S+){0,2}$/.test(n.value)) throw new FlowError(`The check "${n.name}" must look for one word, not ${n.value ? 'a sentence' : 'nothing'}.`);
    const known = ['input', 'start', ...flow.edges.filter(e => e.to === n.id).map(e => e.from)];
    const lost = n.kind === 'text' && [...n.template.matchAll(NAMES)].find(m => !known.includes(m[1]));
    if (lost) throw new FlowError(`"${n.name}" uses ${lost[0]}, but that block is not wired straight into it.`);
    const out = flow.edges.filter(e => e.from === n.id);
    const bare = n.kind === 'check' && flow.nodes.find(t => (t.kind === 'approval' || t.kind === 'end') && out.some(e => e.to === t.id));
    if (bare) throw new FlowError(`"${bare.name}" would only get the word from the check "${n.name}". Put an agent or a text block between them.`);
    if (n.kind !== 'end' && !out.length) throw new FlowError(`"${n.name}" has no wire out, so its answer is lost.`);
    for (const branch of splits(n.id) ? (['yes', 'no'] as const) : []) if (!out.some(e => e.branch === branch)) throw new FlowError(`"${n.name}" needs a wire that leaves on ${branch}.`);
  }
  return layout(flow);
}

const TRIES = 3;

/** What to tell the model about a flow that did not work. Null when a retry cannot help, such as a wrong key. */
function fault(err: unknown): string | null {
  if (err instanceof FlowError) return err.message;
  if (err instanceof z.ZodError) return err.issues.slice(0, 3).map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
  if ((err as { id?: string } | null)?.id === 'STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED') return 'The answer was not JSON in the shape I asked for.';
  return null;
}


/** With a real model this writes a new flow. The demo model cannot, so it opens the closest template. */
export async function draftFlow(description: string, model: string, apiKey?: string): Promise<{ flow: Flow; sample: string; note?: string }> {
  if (model === 'demo') {
    const key = /idea|opinion|review|compare|judge|debate/i.test(description) ? 'panel' : /price|quote|cost|invoice|total/i.test(description) ? 'quote' : 'support';
    const t = TEMPLATES.find(x => x.key === key)!;
    return { flow: t.flow, sample: t.sample, note: 'The demo model cannot write flows, so this is the closest example. Pick a real model under "Drafted by" and add a key to get your own.' };
  }
  const agent = new Agent({ id: 'architect', name: 'Architect', instructions: isPublic() ? GUIDE + NO_WEB : GUIDE, model: resolveModel(model, apiKey) });
  let ask = description;
  for (let left = TRIES; ; left--) {
    try {
      const { object } = await agent.generate(ask, { structuredOutput: { schema: plan } });
      if (!object) throw new FlowError('The answer was empty.');
      return { flow: toFlow(object, model), sample: object.sample.trim().length < 12 ? '' : object.sample.slice(0, 2000) };
    } catch (err) {
      const why = fault(err);
      if (!why) throw err;
      if (left === 1) throw new FlowError(`The model could not write a working flow. The last problem was: ${why} Try a simpler description or another model.`);
      ask = `${description}\n\nYour last flow had this problem: ${why}\nReturn a corrected flow.`;
    }
  }
}
