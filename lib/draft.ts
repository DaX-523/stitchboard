import { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import { flowSchema, planLevels, type Flow } from './flow';
import { resolveModel } from './models';
import { TEMPLATES } from './templates';

const plan = z.object({
  name: z.string(),
  blocks: z
    .array(
      z.object({
        id: z.string().describe('lowercase letters, digits and _'),
        name: z.string(),
        kind: z.enum(['start', 'agent', 'check', 'approval', 'text', 'end']),
        detail: z.string().describe('agent: its instructions. check: the word to look for. approval: the question. text: the template. Empty for start and end.'),
        uses_calculator: z.boolean(),
        reads_web: z.boolean(),
      }),
    )
    .max(12),
  wires: z.array(z.object({ from: z.string(), to: z.string(), branch: z.enum(['yes', 'no', 'none']) })),
});

const GUIDE = `You design small agent flows. Use exactly one start and one end block.
Every other block needs at least one wire in and one wire out. Wires never form a loop.
A check looks for a word in the text it receives, so put an agent before it that replies with one word.
Wires leaving a check or an approval use branch yes or no. All other wires use none.
Put an approval before anything that spends money, sends a message or cannot be undone.
In a text block, {{input}} is the text it receives and {{start}} is the first message.`;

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

export function toFlow(p: z.infer<typeof plan>, model: string): Flow {
  const nodes = p.blocks.map(b => {
    const base = { id: b.id, name: b.name, x: 0, y: 0 };
    if (b.kind === 'agent')
      return { ...base, kind: b.kind, model, instructions: b.detail, prompt: '{{input}}', tools: [...(b.uses_calculator ? ['calculator'] : []), ...(b.reads_web ? ['read_page'] : [])] };
    if (b.kind === 'check') return { ...base, kind: b.kind, op: 'contains', value: b.detail };
    if (b.kind === 'approval') return { ...base, kind: b.kind, question: b.detail };
    if (b.kind === 'text') return { ...base, kind: b.kind, template: b.detail };
    return { ...base, kind: b.kind };
  });
  const edges = p.wires.map((w, i) => ({ id: `e${i}`, from: w.from, to: w.to, ...(w.branch === 'none' ? {} : { branch: w.branch }) }));
  return layout(flowSchema.parse({ name: p.name, nodes, edges }));
}

/** With a real model this writes a new flow. The demo model cannot, so it opens the closest template. */
export async function draftFlow(description: string, model: string, apiKey?: string): Promise<{ flow: Flow; note?: string }> {
  if (model === 'demo') {
    const key = /idea|opinion|review|compare|judge|debate/i.test(description) ? 'panel' : /price|quote|cost|invoice|total/i.test(description) ? 'quote' : 'support';
    return { flow: TEMPLATES.find(t => t.key === key)!.flow, note: 'The demo model cannot write flows, so this is the closest template. Pick a real model and add a key to get your own.' };
  }
  const agent = new Agent({ id: 'architect', name: 'Architect', instructions: GUIDE, model: resolveModel(model, apiKey) });
  let ask = description;
  for (let tries = 0; ; tries++) {
    const { object } = await agent.generate(ask, { structuredOutput: { schema: plan } });
    try {
      return { flow: toFlow(object, model) };
    } catch (err) {
      if (tries === 1) throw new Error('The model could not write a working flow. Try a simpler description.');
      ask = `${description}\n\nYour last flow had this problem: ${(err as Error).message}\nReturn a corrected flow.`;
    }
  }
}
