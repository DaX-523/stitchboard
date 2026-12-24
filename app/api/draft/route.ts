import { z } from 'zod';
import { draftFlow } from '@/lib/draft';
import { handle, modelKey, readBody } from '@/lib/http';

export const maxDuration = 60;

const body = z.object({ description: z.string().min(8, 'Describe the job in a few more words').max(2000), model: z.string().max(120) });

export const POST = handle(async req => {
  const { description, model } = await readBody(req, body);
  return Response.json(await draftFlow(description, model, modelKey(req)));
});
