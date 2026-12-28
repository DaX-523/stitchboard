import { z } from 'zod';
import { FlowError } from './flow';
import { LimitError } from './limits';
import { isPublic, maxSeconds } from './site';

export const LIMIT = 200_000;

export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  if (Number(req.headers.get('content-length')) > LIMIT * 4) throw new FlowError('That request is too large.');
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

/**
 * True for a request that another website made through the visitor's browser. Such a site could spend the visitor's runs,
 * or the owner's own keys on a local copy. A browser lets a foreign page send JSON only after asking us, and we never agree.
 */
export const foreign = (req: Request) =>
  !/^application\/json\b/i.test(req.headers.get('content-type') ?? '') || !['same-origin', 'none', null].includes(req.headers.get('sec-fetch-site'));

/** For the routes that the page itself calls. */
export const handle = (fn: (req: Request) => Promise<Response>) => async (req: Request) => {
  if (foreign(req)) return Response.json({ error: 'Only the Stitchboard page can do this. Send JSON from the same address.' }, { status: 403 });
  try {
    return await fn(req);
  } catch (err) {
    return problem(err);
  }
};

/** Stops the work when the time is up or the visitor has gone. */
export const limitTime = (req: Request) => AbortSignal.any([req.signal, AbortSignal.timeout(maxSeconds() * 1000)]);

/** What to tell the visitor. An answer from a model company helps them, such as "wrong key". On the public site the rest stays inside. */
export function reason(err: unknown): string {
  const e = err as { message?: string; statusCode?: number; name?: string; code?: string } | null;
  if (err instanceof FlowError) return err.message;
  // An answer from a model company can repeat the visitor's own words, so the log of the public site gets only its status.
  console.error(isPublic() && e?.statusCode ? `${e.name} ${e.statusCode}` : err);
  if (e?.message && (!isPublic() || e.statusCode)) return e.message;
  return 'Something broke on the server. Try again in a minute.';
}

export function problem(err: unknown) {
  if (err instanceof LimitError) return Response.json({ error: err.message }, { status: 429 });
  if (err instanceof FlowError) return Response.json({ error: err.message }, { status: 400 });
  return Response.json({ error: reason(err) }, { status: 500 });
}
