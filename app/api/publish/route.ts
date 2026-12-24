import { z } from 'zod';
import { flowSchema, planLevels } from '@/lib/flow';
import { handle, readBody } from '@/lib/http';
import { publish } from '@/lib/store';

export const POST = handle(async req => {
  const { flow } = await readBody(req, z.object({ flow: flowSchema }));
  planLevels(flow);
  return Response.json(await publish(flow));
});
