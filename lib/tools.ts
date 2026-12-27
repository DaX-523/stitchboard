import { createTool } from '@mastra/core/tools';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { z } from 'zod';
import { isPublic } from './site';

/** Arithmetic only: numbers, + - * / %, brackets. No eval. */
export function calculate(expression: string): number {
  const tokens = expression.replace(/,/g, '').match(/\d+(?:\.\d+)?|[-+*/%()]|\S/g) ?? [];
  let i = 0;
  const factor = (): number => {
    const t = tokens[i++];
    if (t === '-') return -factor();
    if (t === '(') {
      const v = sum();
      if (tokens[i++] !== ')') throw new Error('Missing a closing bracket');
      return v;
    }
    if (t === undefined || !/^\d/.test(t)) throw new Error(`Cannot read "${t ?? 'the end'}"`);
    return Number(t);
  };
  const product = (): number => {
    let v = factor();
    while (['*', '/', '%'].includes(tokens[i])) {
      const op = tokens[i++];
      const r = factor();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  const value = sum();
  if (i < tokens.length) throw new Error(`Cannot read "${tokens[i]}"`);
  if (!Number.isFinite(value)) throw new Error('The result is not a number');
  return value;
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    // Only global unicast (2000::/3) is public. This also drops ::1, fc00::/7, fe80::/10 and mapped IPv4.
    return !/^[23]/.test(v) || v.startsWith('2002:') || v.startsWith('2001:0:') || v.startsWith('2001::');
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19))
  );
}

/** Reads a public web page. Private addresses are refused, and the checked address is the one we connect to. */
export async function readPage(raw: string): Promise<string> {
  if (isPublic()) throw new Error('Reading web pages is off on this demo site');
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username) throw new Error('Only plain https links are allowed');
  const found = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (!found.length || found.some(f => isPrivateAddress(f.address))) throw new Error('That address is not public');
  const pinned = found[0];
  const dispatcher = new Agent({
    connect: {
      lookup: (_h, opts, cb) =>
        (opts as { all?: boolean }).all
          ? (cb as unknown as (e: null, a: unknown) => void)(null, [pinned])
          : cb(null, pinned.address, pinned.family),
    },
  });
  try {
    const res = await undiciFetch(url, { dispatcher, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`The page answered ${res.status}`);
    if (!/text\/|json/.test(res.headers.get('content-type') ?? '')) throw new Error('That link is not a text page');
    let html = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body!) {
      html += decoder.decode(chunk as Uint8Array, { stream: true });
      if (html.length > 400_000) break;
    }
    return html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 6000);
  } finally {
    await dispatcher.destroy().catch(() => {});
  }
}

export const tools = {
  calculator: createTool({
    id: 'calculator',
    description: 'Works out an arithmetic expression, for example (1200 * 18) / 100',
    inputSchema: z.object({ expression: z.string().max(200) }),
    execute: async ({ expression }) => ({ result: calculate(expression) }),
  }),
  read_page: createTool({
    id: 'read_page',
    description: 'Reads the text of a public https web page',
    inputSchema: z.object({ url: z.string().max(500) }),
    execute: async ({ url }) => ({ text: await readPage(url) }),
  }),
  current_time: createTool({
    id: 'current_time',
    description: 'Gives the current date and time in UTC',
    inputSchema: z.object({}),
    execute: async () => ({ now: new Date().toISOString() }),
  }),
};
