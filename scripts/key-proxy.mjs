/**
 * Lets a sandbox use OpenRouter without ever holding the key.
 * It listens on this computer only, adds the key, allows only the models you name, and stops at a spending limit.
 *   MAX_USD=0.2 node --env-file=.env scripts/key-proxy.mjs 3230 anthropic/claude-haiku-5.5
 */
import { createServer } from 'node:http';

const [port, ...models] = process.argv.slice(2);
const key = process.env.OPENROUTER_API_KEY;
const limit = Number(process.env.MAX_USD ?? 0.1);
if (!key || !port || !models.length) throw new Error('Usage: node --env-file=.env scripts/key-proxy.mjs PORT MODEL...');
let spent = 0;

createServer(async (req, res) => {
  const say = (status, message) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message } }));
  try {
    if (req.method === 'GET' && req.url === '/spent') return res.end(`${spent}\n`);
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return say(404, 'Only /v1/chat/completions is open.');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (!models.includes(body.model)) return say(403, `This proxy only allows ${models.join(', ')}.`);
    if (spent >= limit) return say(402, `The $${limit} limit for this test is used up.`);
    const up = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ ...body, usage: { include: true } }),
    });
    res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json' });
    const decoder = new TextDecoder();
    let tail = '';
    for await (const chunk of up.body) {
      res.write(chunk);
      tail = (tail + decoder.decode(chunk, { stream: true })).slice(-6000);
    }
    res.end();
    spent += Number(tail.match(/"cost":\s*([\d.e-]+)/)?.[1] ?? 0);
  } catch (err) {
    if (res.headersSent) res.end();
    else say(502, err instanceof Error ? err.message : 'The proxy failed.');
  }
}).listen(Number(port), '127.0.0.1', () => console.log(`Key proxy ready on ${port}, limit $${limit}`));
