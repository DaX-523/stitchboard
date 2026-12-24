import { defineToolPlugin } from 'openclaw/plugin-sdk/tool-plugin';
import { Type } from 'typebox';

type Outcome = { runId?: string; status?: string; output?: string; error?: string };

/** Turns the API answer into text for the agent. Approvals are left to a person on purpose. */
export function describe(flow: string, r: Outcome): string {
  if (r.status === 'done') return r.output || `The ${flow} flow finished with no text.`;
  if (r.status === 'waiting')
    return `The ${flow} flow has stopped and needs a person to approve it. Run id: ${r.runId}. Tell the user. You cannot approve it yourself.`;
  throw new Error(r.error ?? 'The flow failed.');
}

export default defineToolPlugin({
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
      async execute({ flow, message }, config, context) {
        const f = config.flows.find(x => x.name === flow);
        if (!f) throw new Error(`No flow called "${flow}". Try: ${config.flows.map(x => x.name).join(', ')}`);
        const res = await fetch(new URL(`/api/v1/flows/${encodeURIComponent(f.id)}/run`, config.baseUrl), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${f.key}`,
            ...(config.modelKey ? { 'x-model-key': config.modelKey } : {}),
          },
          body: JSON.stringify({ input: message }),
          signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(context.signal ? [context.signal] : [])]),
        });
        return describe(flow, (await res.json().catch(() => ({ error: `Stitchboard answered ${res.status}.` }))) as Outcome);
      },
    }),
  ],
});
