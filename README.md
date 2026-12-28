# Stitchboard

**Try it: [stitchboard.dakshdhama.in](https://stitchboard.dakshdhama.in)** (no sign-up, no key needed, two runs a day)

[![Stitchboard: a drafted flow waits for a person to approve the reply](docs/media/cover.webp)](docs/media/demo.mp4)

[Watch the one-minute video](docs/media/demo.mp4). It has no sound. The answers in it come from Claude Haiku 5.5, and two waits are shortened.

Draw a flow of AI agents, run it, test it, then publish it as an API or take the code. Every flow is compiled to a [Mastra](https://mastra.ai) workflow.

Built with [Claude Code](https://claude.com/claude-code).

Inspired by agent studios such as Lyzr. All code here is original. It is not affiliated with Lyzr or Mastra.

## What it does

- **Canvas** with six blocks: start, agent, check (yes or no), approval, text and end. New blocks join themselves to the one you selected, on the side you choose, and it works on a phone without drawing wires
- **Agents side by side**: blocks at the same depth run at the same time
- **Human approval**: the run is saved, stops, and continues when you answer
- **Live trace** with time, tokens and tool calls for every block
- **Tests**: a list of messages with the text each answer must contain, and Yes or No for its approvals
- **Publish**: each flow gets its own API address and secret key
- **Get code**: exports a standalone Mastra TypeScript file
- **Describe a job**: a model drafts the flow, and tries again with the reason if the drawing is broken
- **Three ready-made flows** with ten tests each: Inbox sorter, Invoice checker and Before you send
- **OpenClaw plugin** in `openclaw-plugin/` that lets an OpenClaw agent run your published flows, and pass on your answer when one waits for approval

[How it works, in plain words](docs/HOW_IT_WORKS.md) · [Test results on a real model](docs/RESULTS.md) · [A recorded OpenClaw conversation](docs/OPENCLAW_TEST.md)

## Run it

Needs Node 22.13 or newer.

```bash
npm install
npm run dev      # http://localhost:3000
npm test
```

It opens on a demo model with prepared answers, so you can try everything without a key. For real answers, press **Add model key**, paste an [OpenRouter](https://openrouter.ai/keys) key and pick a model for all agents. Any `provider/model` id that Mastra knows works.

Only for yourself, on your own computer? Put `OPENROUTER_API_KEY=...` and `ALLOW_SERVER_KEYS=1` in `.env`, and you never have to paste the key.

## How a flow runs

1. `lib/flow.ts` checks the drawing (one start, no loops, no loose blocks) and groups blocks by depth.
2. `lib/engine.ts` turns each block into a Mastra step and each group into a `.parallel()` call.
3. A block reads the results of the blocks wired into it. If no wire is active, it is skipped.
4. An approval calls `suspend()`. Mastra saves the run, and `resume()` picks it up later, even after a restart.

## API

```bash
curl -X POST https://YOUR_HOST/api/v1/flows/FLOW_ID/run \
  -H "Authorization: Bearer sb_..." -H "Content-Type: application/json" \
  -d '{"input": "I was charged twice"}'
```

`status` is `done`, `waiting` or `failed`. A `waiting` answer also has the `question` and the `text` to judge. Reply with `{"runId": "...", "approved": true}` on the same address. Agents on a real model need your model key in an `x-model-key` header.

## Test it on a real model

```bash
npm run samples        # every test of the three ready-made flows, written to docs/RESULTS.md
npm run try-openclaw   # an OpenClaw agent in Docker runs a flow and answers its approval
```

Both need `OPENROUTER_API_KEY` in `.env` and cost a few cents. `try-openclaw` also needs the app running with `ALLOW_SERVER_KEYS=1` and the Docker image from [openclaw-plugin/README.md](openclaw-plugin/README.md). `npm run samples` stops before it starts if the key has already spent `MAX_USD` (1 unless you set it).

## Safety choices

- Your model key stays in the browser tab, goes out only with your runs, and is never saved on the server.
- Only a hash of each publish key is stored.
- The web page tool reads public https pages only. It refuses private addresses and redirects.
- The calculator is a small parser. It does not use `eval`.
- Other websites cannot start runs through your browser. The page's own routes take JSON from the same address only.
- `npm run dev` and `npm start` listen on this computer only. Add `-- -H 0.0.0.0` to open them to your network, but not with `ALLOW_SERVER_KEYS=1`: anyone there could spend your credit.

There are no accounts. Anyone who can open the app can use it, so keep your own copy private or use the public mode below.

## The public site

`PUBLIC_SITE=1` makes the app safe to share. On Vercel it is on unless you set `PUBLIC_SITE=0`. Then:

- Agents use the demo model until a visitor pastes their own key. Keys on the server are never used, even with `ALLOW_SERVER_KEYS=1`
- Publishing flows and the web page tool are off, on the page and in the API
- Each visitor gets 2 runs in 24 hours, and the whole site gets 60. A set of up to 10 tests or a drafted flow counts as one run
- One request may work for 60 seconds, then it is stopped
- If the database cannot count, nothing runs
- Visitors are counted by a code made from their network address. The address itself is not saved
- A waiting run can be answered for 24 hours. A timer erases older ones every hour

The numbers are in `lib/limits.ts` and `lib/site.ts`, and `tests/public-site.test.ts` checks every rule. The limits trust the `x-forwarded-for` header, which Vercel writes itself. On another host, put a proxy in front that does the same, and call `/api/cleanup` every hour.

The page is built once and served as a file, so set `PUBLIC_SITE` and `ALLOW_SERVER_KEYS` before `npm run build`, not only before `npm start`.

## Deploy on Vercel

1. Add a free [Turso](https://vercel.com/marketplace/tursocloud) database to the project, so that approvals and limits work across servers. The app reads the settings that Vercel adds for it.
2. Set `CRON_SECRET` to a long random text. It protects the cleanup, which `vercel.json` calls every hour.
3. Add a rate limit in Vercel's firewall, so that a flood is turned away before it reaches the app. The free plan has one: `vercel firewall rules add "Flood limit" --condition '{"type":"path","op":"pre","value":"/"}' --action rate_limit --rate-limit-window 600 --rate-limit-requests 100 --rate-limit-keys ip --yes`, then `vercel firewall publish`.
4. Deploy. For a private copy with publishing, set `PUBLIC_SITE=0` and keep Vercel's login protection on.

## Licence

[MIT](LICENSE)
