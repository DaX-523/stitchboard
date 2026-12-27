import { createClient, type InStatement, type ResultSet } from '@libsql/client';
import { LibSQLStore } from '@mastra/libsql';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { FlowError, flowSchema, type Flow } from './flow';
import { KEEP_HOURS, isPublic } from './site';

const g = globalThis as unknown as { sbStore?: LibSQLStore; sbDb?: Promise<{ execute: (s: InStatement) => Promise<ResultSet> }> };

/** Turso's own names are what Vercel sets when you add the database there. */
const remote = () => process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL;

/** Vercel's disk is read-only apart from /tmp, which is wiped often. Runs work there, but nothing can be published. */
const temporary = () => !remote() && !!process.env.VERCEL;

function connection() {
  const url = remote() ?? (temporary() ? 'file:/tmp/stitchboard.db' : 'file:./data/stitchboard.db');
  if (url === 'file:./data/stitchboard.db') mkdirSync('data', { recursive: true });
  return { url, authToken: process.env.DATABASE_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN };
}

/** On the public site, deleteOldRuns() removes what these rules call old. Anywhere else saved runs are kept. */
const old = { maxAge: `${KEEP_HOURS}h` as const };
const retention = () => (isPublic() ? { workflows: { workflowSnapshot: old, runOwnership: old } } : undefined);

export const mastraStorage = () => (g.sbStore ??= new LibSQLStore({ id: 'stitchboard', ...connection(), retention: retention() }));

export const db = () =>
  (g.sbDb ??= (async () => {
    const client = createClient(connection());
    await client.batch(
      [
        'CREATE TABLE IF NOT EXISTS published_flows (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, flow TEXT NOT NULL, created_at TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS visits (who TEXT NOT NULL, kind TEXT NOT NULL, hour INTEGER NOT NULL, runs INTEGER NOT NULL, PRIMARY KEY (who, kind, hour))',
      ],
      'write',
    );
    // A local file takes one writer at a time and Mastra may be writing, so wait for a turn. Turso does this itself.
    const execute = async (s: InStatement) => {
      for (let tries = 0; ; tries++) {
        try {
          return await client.execute(s);
        } catch (e) {
          if ((e as { code?: string }).code !== 'SQLITE_BUSY' || tries === 100) throw e;
          await new Promise(r => setTimeout(r, 50));
        }
      }
    };
    return { execute };
  })().catch(err => {
    // Try again on the next request. Without this, one bad moment at the start would break this server until it restarts.
    g.sbDb = undefined;
    throw err;
  }));

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

/** Deletes saved runs and visit counts that are more than a day old. Returns how many saved runs went. */
export async function deleteOldRuns(): Promise<number> {
  const gone = await mastraStorage().prune();
  await (await db()).execute({ sql: 'DELETE FROM visits WHERE hour <= ?', args: [Math.floor(Date.now() / 3_600_000) - KEEP_HOURS] });
  return gone.filter(t => t.table === 'mastra_workflow_snapshot').reduce((sum, t) => sum + t.deleted, 0);
}

export const NO_PUBLISHING = 'Publishing is off on this demo site. Use Get code, or run Stitchboard yourself to publish.';

/** Saves a flow behind its own secret key. Only the hash of the key is stored. */
export async function publish(flow: Flow) {
  if (isPublic()) throw new FlowError(NO_PUBLISHING);
  if (temporary()) throw new FlowError('Publishing needs a database. Set DATABASE_URL, then deploy again.');
  const id = randomBytes(9).toString('base64url').replace(/[-_]/g, 'x').toLowerCase();
  const key = `sb_${randomBytes(24).toString('base64url')}`;
  await (await db()).execute({
    sql: 'INSERT INTO published_flows (id, key_hash, flow, created_at) VALUES (?, ?, ?, ?)',
    args: [id, hash(key), JSON.stringify(flow), new Date().toISOString()],
  });
  return { id, key };
}

export async function openPublished(id: string, key: string): Promise<Flow | null> {
  if (isPublic()) return null;
  const { rows } = await (await db()).execute({ sql: 'SELECT key_hash, flow FROM published_flows WHERE id = ?', args: [id] });
  const stored = Buffer.from(String(rows[0]?.key_hash ?? hash('')));
  const given = Buffer.from(hash(key));
  if (!rows[0] || !timingSafeEqual(stored, given)) return null;
  return flowSchema.parse(JSON.parse(String(rows[0].flow)));
}
