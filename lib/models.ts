import type { MastraModelConfig } from '@mastra/core/llm';

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(p => (p as { text?: string }).text ?? '').join(' ')
      : '';

const HINTS: Record<string, RegExp> = {
  billing: /refund|charg|invoice|payment|money|paid|price/i,
  bug: /error|crash|broken|bug|fail|not work|blank/i,
  urgent: /urgent|asap|down|immediately|right now/i,
  spam: /lottery|winner|crypto offer|click here/i,
};

/** A stand-in model with fixed rules, so the app can be tried and tested without a key. It is not an LLM. */
export function demoReply(system: string, user: string, toolNames: string[], toolResult?: string) {
  if (toolResult) return { text: `[demo] Tool result: ${toolResult}` };
  const sum = user.match(/\d[\d.,]*(?:\s*[-+*/%]\s*\(?\d[\d.,]*\)?)+/)?.[0];
  if (toolNames.includes('calculator') && sum) return { tool: 'calculator', input: { expression: sum } };
  if (toolNames.includes('current_time') && /time|date|today/i.test(user)) return { tool: 'current_time', input: {} };
  const options = system.match(/one of:\s*([^.\n]+)/i)?.[1].split(/,|\bor\b/).map(s => s.trim()).filter(Boolean);
  if (options?.length) {
    const hit = options.find(o => HINTS[o.toLowerCase()]?.test(user)) ?? options.find(o => user.toLowerCase().includes(o.toLowerCase()));
    return { text: hit ?? options[options.length - 1] };
  }
  return { text: `[demo] ${user.replace(/\s+/g, ' ').trim().slice(0, 280)}` };
}

type Msg = { role: string; content: unknown };

export function demoModel() {
  const answer = (o: { prompt: Msg[]; tools?: { name: string }[] }) => {
    const last = o.prompt[o.prompt.length - 1];
    const toolResult =
      last?.role === 'tool' ? JSON.stringify((last.content as { output?: { value?: unknown } }[])[0]?.output?.value ?? '') : undefined;
    const system = o.prompt.filter(m => m.role === 'system').map(m => textOf(m.content)).join('\n');
    const user = textOf([...o.prompt].reverse().find(m => m.role === 'user')?.content);
    const reply = demoReply(system, user, (o.tools ?? []).map(t => t.name), toolResult);
    const out = 'tool' in reply ? 20 : Math.ceil((reply.text ?? '').length / 4);
    return {
      content:
        'tool' in reply
          ? [{ type: 'tool-call' as const, toolCallId: crypto.randomUUID(), toolName: reply.tool!, input: JSON.stringify(reply.input) }]
          : [{ type: 'text' as const, text: reply.text! }],
      finishReason: 'tool' in reply ? { unified: 'tool-calls' as const, raw: 'tool-calls' } : { unified: 'stop' as const, raw: 'stop' },
      usage: {
        inputTokens: { total: Math.ceil((system.length + user.length) / 4), noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: out, text: out, reasoning: undefined },
      },
      warnings: [],
    };
  };
  return {
    specificationVersion: 'v3' as const,
    provider: 'stitchboard',
    modelId: 'demo',
    supportedUrls: {},
    doGenerate: async (o: never) => answer(o),
    doStream: async (o: never) => {
      const a = answer(o);
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] });
            for (const p of a.content) {
              if (p.type === 'text') {
                c.enqueue({ type: 'text-start', id: 't' });
                c.enqueue({ type: 'text-delta', id: 't', delta: p.text });
                c.enqueue({ type: 'text-end', id: 't' });
              } else c.enqueue(p);
            }
            c.enqueue({ type: 'finish', finishReason: a.finishReason, usage: a.usage });
            c.close();
          },
        }),
      };
    },
  };
}

/** The visitor's own key is used for the call and never stored. Server keys are used only when ALLOW_SERVER_KEYS=1. */
export function resolveModel(id: string, apiKey?: string): MastraModelConfig {
  if (id === 'demo') return demoModel() as unknown as MastraModelConfig;
  if (!/^[\w.-]+\/[\w./:~-]+$/.test(id)) throw new Error(`"${id}" is not a model id. Use provider/model.`);
  if (apiKey) return { id: id as `${string}/${string}`, apiKey };
  if (process.env.ALLOW_SERVER_KEYS === '1') return id as `${string}/${string}`;
  throw new Error(`Add an API key to use ${id}, or switch the agent to the demo model.`);
}
