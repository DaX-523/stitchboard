import { defineToolPlugin } from 'openclaw/plugin-sdk/tool-plugin';
import { Type } from 'typebox';
import { guard, type Asked } from './guard.js';

type Outcome = { runId?: string; status?: string; output?: string; error?: string; question?: string; text?: string };
type Flow = { name: string; id: string; key: string; about?: string };
type Config = { baseUrl: string; modelKey?: string; flows: Flow[] };

const ANSWER = 'stitchboard_answer_approval';
/** Runs that are waiting for a person. Kept in memory only. */
const asked = new Map<string, Asked>();

/** Turns the API answer into text for the agent. */
export function describe(flow: string, r: Outcome): string {
  // Without the first line, models tell the user that a reply was sent or a refund was paid.
  if (r.status === 'done') return `The ${flow} flow finished. It only writes text, so nothing has been sent or paid. Its result:\n${r.output || '(no text)'}`;
  if (r.status === 'waiting')
    return [
      `The ${flow} flow has stopped and is waiting for a person.`,
      `Run id: ${r.runId}`,
      `Question: ${r.question ?? 'Go ahead?'}`,
      `Text to judge:\n${r.text ?? ''}`,
      `Show the question and the text to the user and wait for their answer. Do not decide for them. Then call ${ANSWER} with this run id.`,
    ].join('\n');
  throw new Error(r.error ?? 'The flow failed.');
}

async function call(flow: string, body: object, config: Config, signal?: AbortSignal): Promise<string> {
  const f = config.flows.find(x => x.name === flow);
  if (!f) throw new Error(`No flow called "${flow}". Try: ${config.flows.map(x => x.name).join(', ')}`);
  const res = await fetch(new URL(`/api/v1/flows/${encodeURIComponent(f.id)}/run`, config.baseUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${f.key}`,
      ...(config.modelKey ? { 'x-model-key': config.modelKey } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]),
  });
  const r = (await res.json().catch(() => ({ error: `Stitchboard answered ${res.status}.` }))) as Outcome;
  if (r.runId) {
    asked.delete(r.runId);
    if (r.status === 'waiting') asked.set(r.runId, { question: r.question, text: r.text });
    if (asked.size > 200) asked.delete(asked.keys().next().value!);
  }
  return describe(flow, r);
}

const plugin: ReturnType<typeof defineToolPlugin> = defineToolPlugin({
  id: 'stitchboard-flows',
  name: 'Stitchboard flows',
  description: 'Run agent flows that you drew and published in Stitchboard.',
  configSchema: Type.Object(
    {
      baseUrl: Type.String({ description: 'Address of your Stitchboard site, for example https://stitchboard.example.com' }),
      modelKey: Type.Optional(Type.String({ description: 'Model API key, needed when a flow uses a real model' })),
      flows: Type.Array(
        Type.Object(
          {
            name: Type.String({ description: 'Short name the agent uses, for example support' }),
            id: Type.String({ description: 'Flow id from the Publish window' }),
            key: Type.String({ description: 'Flow key from the Publish window' }),
            about: Type.Optional(Type.String({ description: 'When to use this flow' })),
          },
          { additionalProperties: false },
        ),
      ),
    },
    { additionalProperties: false },
  ),
  tools: tool => [
    tool({
      name: 'stitchboard_list_flows',
      label: 'List Stitchboard flows',
      description: 'List the published Stitchboard flows you can run and when to use each one.',
      parameters: Type.Object({}),
      execute: (_params, config) => config.flows.map(f => ({ name: f.name, about: f.about ?? '' })),
    }),
    tool({
      name: 'stitchboard_run_flow',
      label: 'Run Stitchboard flow',
      description: 'Send a message through a published Stitchboard flow and return its result.',
      parameters: Type.Object({
        flow: Type.String({ description: 'Flow name from stitchboard_list_flows' }),
        message: Type.String({ description: 'The message that starts the flow' }),
      }),
      execute: ({ flow, message }, config, context) => call(flow, { input: message }, config, context.signal),
    }),
    tool({
      name: ANSWER,
      label: 'Answer a waiting Stitchboard flow',
      description:
        'Pass on the answer a person gave to a Stitchboard flow that is waiting for approval. Use it only after the user has said yes or no to the question in this chat. A yes is also confirmed with the user by OpenClaw.',
      parameters: Type.Object({
        flow: Type.String({ description: 'Flow name from stitchboard_list_flows' }),
        runId: Type.String({ description: 'Run id from the flow that is waiting' }),
        approved: Type.Boolean({ description: 'true if the user said yes, false if they said no' }),
      }),
      execute: ({ flow, runId, approved }, config, context) => call(flow, { runId, approved }, config, context.signal),
    }),
  ],
});

// The model could claim that the user agreed. So before a yes leaves, OpenClaw itself asks the person, outside the model's control.
const register = plugin.register;
plugin.register = api => {
  api.on('before_tool_call', event => (event.toolName === ANSWER ? guard(event.params, asked) : undefined));
  return register(api);
};

export default plugin;
