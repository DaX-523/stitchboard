import type { MastraModelConfig } from '@mastra/core/llm';
import { FlowError } from './flow';
import { PUBLIC_PROVIDERS, isPublic, serverKeys } from './site';
import { PREPARED } from './templates';

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(p => (p as { text?: string }).text ?? '').join(' ')
      : '';

/** Words that give a message away. They stand in for understanding. */
const HINTS: Record<string, RegExp> = {
  billing: /refund|charg|invoice|payment|money|paid|price/i,
  refund: /refund|charg|money back/i,
  bug: /error|crash|broken|bug|fail|not work|blank/i,
  urgent: /urgent|asap|down|immediately|right now/i,
  spam: /lottery|winner|crypto offer|click here/i,
  order: /\border|\bbuy\b|deliver|can i (?:get|have)|i(?:'d| would) like|i(?:'ll| will) take|i want|i need/i,
  complaint: /complain|upset|angry|terrible|awful|broken|damaged|wrong|late\b|never (?:came|arrived)|disappoint/i,
  question: /\?/,
};

/** Finds the words an agent may choose from, as in "reply with one of: a, b", "one word: a or b" or "answer with a or b". */
function choices(system: string): string[] {
  const list = system.match(/(?:one of|one word|either|only|answer|reply|respond)[^.:\n]*:\s*([^.\n]+)/i)?.[1] ?? system.match(/(?:answer|reply|respond)(?: only)? with (?:only |just |the word )*([^.\n]+ or [^.\n]+)/i)?.[1] ?? '';
  const words = list.split(/,|\bor\b/).map(w => w.replace(/["'“”‘’]/g, '').trim()).filter(Boolean);
  return words.length > 1 && words.every(w => w.split(/\s+/).length <= 2) ? words : [];
}

const cut = (s: string, max: number) => ((s = s.replace(/\s+/g, ' ').trim()).length > max ? `${s.slice(0, max).trimEnd()}…` : s);

/** A stand-in model with fixed rules, so the app can be tried and tested without a key. It is not an LLM. */
export function demoReply(system: string, user: string, toolNames: string[], toolResult?: string) {
  if (toolResult) {
    const { result, now } = JSON.parse(toolResult) ?? {};
    return { text: String(result ?? now ?? toolResult) };
  }
  const sum = user.match(/(?<![\d.,])\d[\d.,]{0,20}(?:\s{0,3}[-+*/%]\s{0,3}\(?\d[\d.,]{0,20}\)?){1,40}/)?.[0];
  if (toolNames.includes('calculator') && sum) return { tool: 'calculator', input: { expression: sum } };
  if (toolNames.includes('current_time') && /time|date|today/i.test(user)) return { tool: 'current_time', input: {} };
  const options = choices(system);
  if (options.length) {
    const hit = options.find(o => new RegExp(`\\b${o.replace(/[^\w\s]/g, '.')}`, 'i').test(user)) ?? options.find(o => HINTS[o.toLowerCase()]?.test(user));
    return { text: hit ?? options[options.length - 1] };
  }
  const prepared = PREPARED.find(([start]) => system.includes(start))?.[1];
  if (prepared) return { text: `[demo] ${prepared}` };
  const given = user.match(/^First message:\n([\s\S]*?)\n\nFrom the step before:/)?.[1] ?? user;
  return { text: `[demo] A real model would write this part. Its instructions: "${cut(system, 160)}" The message: "${cut(given, 280)}"` };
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

/** The visitor's own key is used for the call and never stored. Server keys are used only when ALLOW_SERVER_KEYS=1, and never on the public site. */
export function resolveModel(id: string, apiKey?: string): MastraModelConfig {
  if (id === 'demo') return demoModel() as unknown as MastraModelConfig;
  if (!/^[\w.-]+\/[\w./:~-]+$/.test(id)) throw new FlowError(`"${id}" is not a model id. Use provider/model.`);
  if (isPublic() && !PUBLIC_PROVIDERS.includes(id.split('/')[0])) throw new FlowError(`This demo site cannot use ${id}. It takes keys from OpenRouter, Google, OpenAI, Anthropic and Groq.`);
  if (apiKey) return { id: id as `${string}/${string}`, apiKey };
  if (serverKeys()) return id as `${string}/${string}`;
  throw new FlowError(`Add an API key to use ${id}, or switch the agent to the demo model.`);
}
