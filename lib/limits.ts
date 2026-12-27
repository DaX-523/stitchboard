import { createHmac } from 'node:crypto';
import { FlowError } from './flow';
import { isPublic } from './site';
import { db } from './store';

/**
 * What one visitor may use, and what the whole site may use in a day.
 * A normal run writes about 50 rows and a very large one about 200, so the site stays under the 10 million rows a month that Turso gives for free.
 */
export const LIMITS = {
  run: { hour: 60, day: 200, site: 1500 },
  answer: { hour: 120, day: 400, site: 3000 },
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

/** Counts runs against the limits, or throws. One statement checks and counts, so runs sent at the same moment cannot slip past. */
export async function spend(req: Request, kind: Kind, runs = 1): Promise<void> {
  if (!isPublic()) return;
  const who = visitor(req);
  const now = Date.now();
  const hour = Math.floor(now / HOUR);
  const limit = LIMITS[kind];
  const used = 'SELECT COALESCE(SUM(runs), 0) FROM visits WHERE kind = :kind AND hour > :hour - 24';
  const client = await db();
  const { rowsAffected } = await client.execute({
    sql: `INSERT INTO visits (who, kind, hour, runs) SELECT :who, :kind, :hour, :runs
          WHERE (${used} AND who = :who AND hour = :hour) + :runs <= :perHour
            AND (${used} AND who = :who) + :runs <= :perDay
            AND (${used}) + :runs <= :perSite
          ON CONFLICT (who, kind, hour) DO UPDATE SET runs = runs + excluded.runs`,
    args: { who, kind, hour, runs, perHour: limit.hour, perDay: limit.day, perSite: limit.site },
  });
  if (rowsAffected) return;

  const { rows } = await client.execute({
    sql: `SELECT (${used} AND who = :who AND hour = :hour) AS hour, (${used} AND who = :who) AS day`,
    args: { who, kind, hour },
  });
  const left = Math.max(0, Math.min(limit.hour - Number(rows[0].hour), limit.day - Number(rows[0].day)));
  const what = kind === 'run' ? 'runs' : 'answers';
  if (left >= runs) throw new LimitError('This free demo has done all the runs it can for today. Please come back tomorrow.');
  const minutes = Math.ceil(((hour + 1) * HOUR - now) / 60_000);
  const wait = Number(rows[0].day) + runs > limit.day ? 'Please come back tomorrow.' : `Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  throw new LimitError(
    runs > 1 && left > 0
      ? `That needs ${runs} ${what}, and you have ${left} left for now. ${wait}`
      : `This free demo gives each visitor ${limit.hour} ${what} an hour and ${limit.day} a day, and you have used them. ${wait}`,
  );
}
