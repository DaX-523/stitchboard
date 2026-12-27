import { z } from 'zod';
import { resumeFlow, runFlow } from '@/lib/engine';
import { modelKey, problem, readBody } from '@/lib/http';
import { openPublished } from '@/lib/store';

export const maxDuration = 60;

const body = z.union([
  z.object({ input: z.string().min(1).max(8000) }),
  z.object({ runId: z.uuid(), approved: z.boolean(), node: z.string().max(40).optional() }),
]);

/** Runs a published flow. Send { input } to start, or { runId, approved } to answer an approval. Add node (the waitingFor value) to say which one. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const flow = await openPublished(id, req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    if (!flow) return Response.json({ error: 'Wrong flow id or key.' }, { status: 401 });
    const b = await readBody(req, body);
    const opts = { apiKey: modelKey(req), scope: id };
    const r = 'input' in b ? await runFlow(flow, b.input, opts) : await resumeFlow(flow, b.runId, b.approved, { ...opts, node: b.node });
    return Response.json(r, { status: r.status === 'failed' ? 502 : 200 });
  } catch (err) {
    return problem(err);
  }
}
