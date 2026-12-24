import { createClient, type Client } from '@libsql/client';
import { LibSQLStore } from '@mastra/libsql';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { FlowError, flowSchema, type Flow } from './flow';

const g = globalThis as unknown as { sbStore?: LibSQLStore; sbDb?: Promise<Client> };

/** Vercel's disk is read-only apart from /tmp, which is wiped often. Runs work there, but nothing can be published. */
const temporary = () => !process.env.DATABASE_URL && !!process.env.VERCEL;

function connection() {
  const url = process.env.DATABASE_URL ?? (temporary() ? 'file:/tmp/stitchboard.db' : 'file:./data/stitchboard.db');
  if (url === 'file:./data/stitchboard.db') mkdirSync('data', { recursive: true });
  return { url, authToken: process.env.DATABASE_AUTH_TOKEN };
}

export const mastraStorage = () => (g.sbStore ??= new LibSQLStore({ id: 'stitchboard', ...connection() }));

const db = () =>
  (g.sbDb ??= (async () => {
    const client = createClient(connection());
    await client.execute(
      'CREATE TABLE IF NOT EXISTS published_flows (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, flow TEXT NOT NULL, created_at TEXT NOT NULL)',
    );
    return client;
  })());

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

/** Saves a flow behind its own secret key. Only the hash of the key is stored. */
export async function publish(flow: Flow) {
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
  const { rows } = await (await db()).execute({ sql: 'SELECT key_hash, flow FROM published_flows WHERE id = ?', args: [id] });
  const stored = Buffer.from(String(rows[0]?.key_hash ?? hash('')));
  const given = Buffer.from(hash(key));
  if (!rows[0] || !timingSafeEqual(stored, given)) return null;
  return flowSchema.parse(JSON.parse(String(rows[0].flow)));
}
