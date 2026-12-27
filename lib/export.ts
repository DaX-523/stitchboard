import { planLevels, type Flow, type FlowNode } from './flow';

const js = (v: unknown) => JSON.stringify(v);
const v = (id: string) => `${id.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())}Step`;

/** Writes the flow as a standalone Mastra file that no longer needs this editor. */
export function exportCode(flow: Flow): string {
  const levels = planLevels(flow);
  const kinds = new Set(flow.nodes.map(n => n.kind));
  const usedTools = new Set(flow.nodes.flatMap(n => (n.kind === 'agent' ? n.tools : [])));

  const body = (n: FlowNode): string => {
    switch (n.kind) {
      case 'start':
        return `return { status: 'done' as const, text: start };`;
      case 'end':
        return `return { status: 'done' as const, text: input };`;
      case 'text':
        return `return { status: 'done' as const, text: fill(${js(n.template)}, values) };`;
      case 'check': {
        const a = "input.trim().toLowerCase().replace(/\\s+/g, ' ')";
        const b = js(n.value.trim().toLowerCase().replace(/\s+/g, ' '));
        const test = n.op === 'equals' ? `${a} === ${b}` : `${n.op === 'not_contains' ? '!' : ''}${a}.includes(${b})`;
        return `return { status: 'done' as const, text: input, branch: ${test} ? ('yes' as const) : ('no' as const) };`;
      }
      case 'approval':
        return `if (!resumeData) return await suspend({ question: ${js(n.question)}, text: input });
    return { status: 'done' as const, text: input, branch: resumeData.approved ? ('yes' as const) : ('no' as const) };`;
      case 'agent':
        return `const agent = new Agent({
      id: ${js(n.id)},
      name: ${js(n.name)},
      instructions: ${js(n.instructions)},
      model: ${js(n.model === 'demo' ? 'google/gemini-flash-latest' : n.model)},${n.tools.length ? `\n      tools: { ${n.tools.join(', ')} },` : ''}
    });
    const reply = await agent.generate(fill(${js(n.prompt)}, values), { maxSteps: 5 });
    return { status: 'done' as const, text: reply.text };`;
    }
  };

  const step = (n: FlowNode) => {
    const wires = flow.edges.filter(e => e.to === n.id).map(e => ({ from: e.from, name: flow.nodes.find(x => x.id === e.from)!.name, ...(e.branch ? { branch: e.branch } : {}) }));
    return `const ${v(n.id)} = createStep({
  id: ${js(n.id)},
  inputSchema: z.any(),
  outputSchema: result,${n.kind === 'approval' ? `\n  resumeSchema: z.object({ approved: z.boolean() }),\n  suspendSchema: z.object({ question: z.string(), text: z.string() }),` : ''}
  execute: async ({ getStepResultAsync, getInitData${n.kind === 'approval' ? ', resumeData, suspend' : ''} }) => {
    ${n.kind === 'start' ? 'const { input: start } = getInitData() as { input: string };' : `const { input, values, skip } = await gather(getStepResultAsync, getInitData, ${js(wires)});
    if (skip) return { status: 'skipped' as const, text: '' };`}
    ${body(n)}
  },
});`;
  };

  const toolCode = [
    usedTools.has('calculator') &&
      `const calculator = createTool({
  id: 'calculator',
  description: 'Works out one operation on two numbers',
  inputSchema: z.object({ a: z.number(), op: z.enum(['+', '-', '*', '/']), b: z.number() }),
  execute: async ({ a, op, b }) => ({ result: op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : a / b }),
});`,
    usedTools.has('current_time') &&
      `const current_time = createTool({
  id: 'current_time',
  description: 'Gives the current date and time in UTC',
  inputSchema: z.object({}),
  execute: async () => ({ now: new Date().toISOString() }),
});`,
    usedTools.has('read_page') &&
      `// Fetches any https link the model asks for. Add an allow list before you run this on a server.
const read_page = createTool({
  id: 'read_page',
  description: 'Reads the text of a public https web page',
  inputSchema: z.object({ url: z.string().url().startsWith('https://') }),
  execute: async ({ url }) => {
    const html = await (await fetch(url, { signal: AbortSignal.timeout(8000) })).text();
    return { text: html.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').slice(0, 6000) };
  },
});`,
  ].filter(Boolean);

  const chain = levels.map(l => (l.length === 1 ? `  .then(${v(l[0].id)})` : `  .parallel([${l.map(n => v(n.id)).join(', ')}])`)).join('\n');

  return `// ${flow.name.replace(/[\r\n]/g, ' ')}: exported from Stitchboard.
// npm install @mastra/core zod${kinds.has('approval') ? '\n// Approvals pause the run, so give your Mastra instance a storage adapter to resume later.' : ''}
${kinds.has('agent') ? "import { Agent } from '@mastra/core/agent';\n" : ''}${usedTools.size ? "import { createTool } from '@mastra/core/tools';\n" : ''}import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';

const result = z.object({
  status: z.enum(['done', 'skipped']),
  text: z.string(),
  branch: z.enum(['yes', 'no']).optional(),
});
type Result = z.infer<typeof result>;
type Wire = { from: string; name: string; branch?: 'yes' | 'no' };
${kinds.has('agent') || kinds.has('text') ? `
const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\\{\\{\\s*([a-z][a-z0-9_]*)\\s*\\}\\}/g, (whole, key) => values[key] ?? whole);
` : ''}
async function gather(read: (id: string) => Promise<any>, init: () => any, wires: Wire[]) {
  const values: Record<string, string> = { start: init().input };
  const parts: { name: string; text: string }[] = [];
  for (const w of wires) {
    const up = (await read(w.from)) as Result | null;
    if (up?.status !== 'done' || (w.branch && w.branch !== up.branch)) continue;
    values[w.from] = up.text;
    parts.push({ name: w.name, text: up.text });
  }
  const input = parts.length === 1 ? parts[0].text : parts.map(p => \`\${p.name}:\\n\${p.text}\`).join('\\n\\n');
  return { input, values: { ...values, input }, skip: parts.length === 0 };
}
${toolCode.length ? `\n${toolCode.join('\n\n')}\n` : ''}
${flow.nodes.map(step).join('\n\n')}

export const workflow = createWorkflow({
  id: ${js(flow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow')},
  inputSchema: z.object({ input: z.string() }),
  outputSchema: z.any(),
})
${chain}
  .commit();
`;
}
