import { z } from 'zod';
import { draftFlow } from '@/lib/draft';
import { handle, limitTime, modelKey, readBody } from '@/lib/http';
import { spend } from '@/lib/limits';
import { resolveModel } from '@/lib/models';

export const maxDuration = 300;

const body = z.object({ description: z.string().min(8, 'Describe the job in a few more words').max(2000), model: z.string().max(120) });

export const POST = handle(async req => {
  const { description, model } = await readBody(req, body);
  const apiKey = modelKey(req);
  resolveModel(model, apiKey);
  await spend(req, 'run');
  return Response.json(await draftFlow(description, model, apiKey, limitTime(req)));
});
