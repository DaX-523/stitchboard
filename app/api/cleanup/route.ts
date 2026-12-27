import { createHash, timingSafeEqual } from 'node:crypto';
import { problem } from '@/lib/http';
import { deleteOldRuns } from '@/lib/store';

export const maxDuration = 60;

const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Deletes saved runs after a day. Vercel calls this every hour (vercel.json) and proves who it is with CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !same(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return Response.json({ error: 'Not allowed.' }, { status: 401 });
  try {
    return Response.json({ deleted: await deleteOldRuns() });
  } catch (err) {
    return problem(err);
  }
}
