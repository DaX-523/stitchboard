# Stitchboard

Draw a flow of AI agents, run it, test it, then publish it as an API or take the code. Every flow is compiled to a [Mastra](https://mastra.ai) workflow.

Inspired by agent studios such as Lyzr. All code here is original. It is not affiliated with Lyzr or Mastra.

## What it does

- **Canvas** with six blocks: start, agent, check (yes or no), approval, text and end
- **Agents side by side**: blocks at the same depth run at the same time
- **Human approval**: the run is saved, stops, and continues when you answer
- **Live trace** with time, tokens and tool calls for every block
- **Tests**: a list of messages with the text each answer must contain
- **Publish**: each flow gets its own API address and secret key
- **Get code**: exports a standalone Mastra TypeScript file
- **Describe a job**: a model drafts the flow, and gets one retry if the drawing is broken
- **OpenClaw plugin** in `openclaw-plugin/` that lets an OpenClaw agent run your published flows

## Run it

Needs Node 22.13 or newer.

```bash
npm install
npm run dev      # http://localhost:3000
npm test
```

It opens on a demo model with fixed replies, so you can try everything without a key. For real answers, press **Add model key**, paste a key, and pick a model in each agent block. Any `provider/model` id that Mastra knows works.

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

`status` is `done`, `waiting` or `failed`. For `waiting`, answer with `{"runId": "...", "approved": true}` on the same address. Agents on a real model need your model key in an `x-model-key` header.

## Safety choices

- Your model key stays in the browser tab, goes out only with your runs, and is never saved on the server.
- Only a hash of each publish key is stored.
- The web page tool reads public https pages only. It refuses private addresses and redirects.
- The calculator is a small parser. It does not use `eval`.

There are no accounts and no rate limits yet. Add both before you put server-side keys (`ALLOW_SERVER_KEYS=1`) on a public site.

## Deploy on Vercel

Create a free [Turso](https://turso.tech) database and set `DATABASE_URL` and `DATABASE_AUTH_TOKEN`. Without them the demo still runs, but publishing is off and waiting approvals can be lost.
