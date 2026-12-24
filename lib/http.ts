import { z } from 'zod';
import { FlowError } from './flow';

export const LIMIT = 200_000;

export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const raw = await req.text();
  if (raw.length > LIMIT) throw new FlowError('That request is too large.');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new FlowError('Send the request as JSON.');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new FlowError(`${issue.path.join('.') || 'Request'}: ${issue.message}`);
  }
  return parsed.data;
}

export const modelKey = (req: Request) => req.headers.get('x-model-key')?.trim() || undefined;

export const handle = (fn: (req: Request) => Promise<Response>) => async (req: Request) => {
  try {
    return await fn(req);
  } catch (err) {
    return problem(err);
  }
};

export function problem(err: unknown) {
  if (err instanceof FlowError) return Response.json({ error: err.message }, { status: 400 });
  console.error(err);
  return Response.json({ error: err instanceof Error ? err.message : 'Something broke on the server.' }, { status: 500 });
}
