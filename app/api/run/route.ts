import { z } from 'zod';
import { resumeFlow, runFlow, type RunEvent, type RunOutcome } from '@/lib/engine';
import { flowSchema, planLevels } from '@/lib/flow';
import { handle, modelKey, readBody } from '@/lib/http';

export const maxDuration = 60;

const body = z.object({
  flow: flowSchema,
  input: z.string().max(8000).default(''),
  /** Present when this call answers a waiting approval. */
  answer: z.object({ runId: z.uuid(), node: z.string().max(40), approved: z.boolean() }).optional(),
});

/** Streams one JSON event per line while the flow runs. The last line is the outcome. */
export const POST = handle(async req => {
  const { flow, input, answer } = await readBody(req, body);
  planLevels(flow);
  const apiKey = modelKey(req);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(c) {
      let open = true;
      const send = (e: RunEvent | ({ type: 'outcome' } & RunOutcome)) => {
        if (open) c.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      };
      req.signal.addEventListener('abort', () => (open = false));
      try {
        const opts = { apiKey, onEvent: send };
        const r = answer ? await resumeFlow(flow, answer.runId, answer.approved, { ...opts, node: answer.node }) : await runFlow(flow, input, opts);
        send({ type: 'outcome', ...r });
      } catch (err) {
        send({ type: 'outcome', runId: '', status: 'failed', error: err instanceof Error ? err.message : String(err) });
      }
      if (open) c.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } });
});
