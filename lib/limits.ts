import { createHmac } from 'node:crypto';
import { FlowError } from './flow';
import { isPublic } from './site';
import { db } from './store';

/**
 * What one visitor and the whole site may use in 24 hours. Strict on purpose: the hosting is free, and it stops for a month when its allowance is used up.
 * A set of tests or a drafted flow counts as one run.
 */
export const LIMITS = {
  run: { visitor: 2, site: 60 },
  answer: { visitor: 6, site: 200 },
};
export type Kind = keyof typeof LIMITS;

export class LimitError extends FlowError {}

const HOUR = 3_600_000;

/** One home or phone often owns a whole IPv6 block and can change address at will, so only the first half counts. */
export function network(ip: string): string {
  const v4 = ip.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (v4 || !ip.includes(':')) return v4 ?? ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map(p => p.replace(/^0+(?=.)/, '')).join(':');
}

/**
 * A code for the visitor. The address itself is never saved.
 * Vercel writes x-forwarded-for itself and drops what the visitor sent. Behind another proxy, the last entry is the one it added.
 */
export function visitor(req: Request): string {
  const ip = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown';
  return createHmac('sha256', process.env.CRON_SECRET ?? '').update(network(ip)).digest('base64url').slice(0, 22);
}

/** Visitors who were just told no, and until when. Asking again then costs no database work. */
const g = globalThis as unknown as { sbShut?: Map<string, { until: number; free: number }> };
const shut = (g.sbShut ??= new Map());
const REMEMBER = 10 * 60_000;

const refusal = (kind: Kind, free: number, wholeSite: boolean) => {
  const hours = Math.max(1, Math.ceil((free - Date.now()) / HOUR));
  const wait = `Try again in about ${hours} ${hours === 1 ? 'hour' : 'hours'}.`;
  return new LimitError(wholeSite ? `This free demo has done all the runs it can for today. ${wait}` : `This free demo gives each visitor ${LIMITS[kind].visitor} ${kind === 'run' ? 'runs' : 'answers'} a day, and you have used them. ${wait}`);
};

/** Counts one use against the limits, or throws. One statement checks and counts, so requests sent at the same moment cannot slip past. */
export async function spend(req: Request, kind: Kind): Promise<void> {
  if (!isPublic()) return;
  const who = visitor(req);
  const now = Date.now();
  for (const key of [`${kind} ${who}`, kind]) {
    const no = shut.get(key);
    if (no && no.until > now) throw refusal(kind, no.free, key === kind);
  }
  const hour = Math.floor(now / HOUR);
  const limit = LIMITS[kind];
  const recent = 'FROM visits WHERE kind = :kind AND hour > :hour - 24';
  const client = await db();
  const { rowsAffected } = await client.execute({
    sql: `INSERT INTO visits (who, kind, hour, runs) SELECT :who, :kind, :hour, 1
          WHERE (SELECT COALESCE(SUM(runs), 0) ${recent} AND who = :who) < :perVisitor
            AND (SELECT COALESCE(SUM(runs), 0) ${recent}) < :perSite
          ON CONFLICT (who, kind, hour) DO UPDATE SET runs = runs + 1`,
    args: { who, kind, hour, perVisitor: limit.visitor, perSite: limit.site },
  });
  if (rowsAffected) return;

  const { rows } = await client.execute({
    sql: `SELECT (SELECT COALESCE(SUM(runs), 0) ${recent} AND who = :who) AS mine, (SELECT MIN(hour) ${recent} AND who = :who) AS since, (SELECT MIN(hour) ${recent}) AS siteSince`,
    args: { who, kind, hour },
  });
  const wholeSite = Number(rows[0].mine) < limit.visitor;
  const free = (Number((wholeSite ? rows[0].siteSince : rows[0].since) ?? hour) + 24) * HOUR;
  if (shut.size > 5000) shut.clear();
  shut.set(wholeSite ? kind : `${kind} ${who}`, { until: Math.min(free, now + REMEMBER), free });
  throw refusal(kind, free, wholeSite);
}
