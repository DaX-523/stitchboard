import { z } from 'zod';
import { runEvals } from '@/lib/engine';
import { flowSchema, planLevels } from '@/lib/flow';
import { handle, modelKey, readBody } from '@/lib/http';
import { spend } from '@/lib/limits';

export const maxDuration = 300;

const body = z.object({
  flow: flowSchema,
  cases: z.array(z.object({ input: z.string().min(1).max(4000), expect: z.string().min(1).max(300), refuse: z.boolean().optional() })).min(1).max(20),
});

export const POST = handle(async req => {
  const { flow, cases } = await readBody(req, body);
  planLevels(flow);
  await spend(req, 'run', cases.length);
  return Response.json({ rows: await runEvals(flow, cases, { apiKey: modelKey(req) }) });
});
