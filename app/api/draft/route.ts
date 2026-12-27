import { z } from 'zod';
import { draftFlow } from '@/lib/draft';
import { handle, modelKey, readBody } from '@/lib/http';
import { spend } from '@/lib/limits';

export const maxDuration = 300;

const body = z.object({ description: z.string().min(8, 'Describe the job in a few more words').max(2000), model: z.string().max(120) });

export const POST = handle(async req => {
  const { description, model } = await readBody(req, body);
  await spend(req, 'run');
  return Response.json(await draftFlow(description, model, modelKey(req)));
});
