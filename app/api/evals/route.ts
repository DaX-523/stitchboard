import { z } from 'zod';
import { check, runEvals } from '@/lib/engine';
import { FlowError, flowSchema } from '@/lib/flow';
import { handle, limitTime, modelKey, readBody } from '@/lib/http';
import { spend } from '@/lib/limits';
import { maxTests } from '@/lib/site';

export const maxDuration = 300;

const body = z.object({
  flow: flowSchema,
  cases: z.array(z.object({ input: z.string().min(1).max(4000), expect: z.string().min(1).max(300), refuse: z.boolean().optional() })).min(1).max(20),
});

export const POST = handle(async req => {
  const { flow, cases } = await readBody(req, body);
  const apiKey = modelKey(req);
  if (cases.length > maxTests()) throw new FlowError(`This demo runs up to ${maxTests()} tests at a time. Take some out and try again.`);
  check(flow, apiKey);
  await spend(req, 'run');
  return Response.json({ rows: await runEvals(flow, cases, { apiKey, signal: limitTime(req) }) });
});
