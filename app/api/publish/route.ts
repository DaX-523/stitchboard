import { z } from 'zod';
import { flowSchema, planLevels } from '@/lib/flow';
import { handle, readBody } from '@/lib/http';
import { isPublic } from '@/lib/site';
import { NO_PUBLISHING, publish } from '@/lib/store';

export const POST = handle(async req => {
  if (isPublic()) return Response.json({ error: NO_PUBLISHING }, { status: 403 });
  const { flow } = await readBody(req, z.object({ flow: flowSchema }));
  planLevels(flow);
  return Response.json(await publish(flow));
});
