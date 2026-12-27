# Stitchboard flows for OpenClaw

Lets an OpenClaw agent list and run flows you published in Stitchboard, and pass on your answer when a flow waits for approval.

```bash
npm install
npm run build
npm run validate
openclaw plugins install . --accept-capabilities
```

Leave out `--accept-capabilities` to read what the plugin asks for first. OpenClaw installs it only after you agree.

Needs Node 24.16 or newer, as OpenClaw does. The plugin is off until it has its settings. In `~/.openclaw/openclaw.json`, with the id and key from the Publish window:

```json
{
  "plugins": {
    "entries": {
      "stitchboard-flows": {
        "enabled": true,
        "config": {
          "baseUrl": "https://your-stitchboard-site",
          "flows": [{ "name": "inbox", "id": "FLOW_ID", "key": "sb_...", "about": "When to use this flow" }]
        }
      }
    }
  }
}
```

Add `modelKey` next to `baseUrl` if your flows use a real model and the site has no key of its own.

## Approvals

| Tool | What it does |
|---|---|
| `stitchboard_list_flows` | Lists your flows and when to use each one |
| `stitchboard_run_flow` | Runs a flow. If it waits for approval, the agent gets the question, the text and the run id |
| `stitchboard_answer_approval` | Sends your yes or no |

The agent cannot approve on its own. Before a yes leaves, OpenClaw itself asks you to allow it, outside the model's control. If you refuse, or do not answer within 5 minutes, nothing is sent and the flow keeps waiting. A no is sent without that second question.

OpenClaw needs a place to ask you, so use a chat that can show approvals, such as its web chat or terminal chat. A single `openclaw agent --message` command cannot show them, so a yes is refused there.

## Try it in Docker

This runs a real OpenClaw with only this plugin, no messaging account and none of your own settings. Your OpenRouter key stays outside the container.

```bash
docker build -f docker/Dockerfile -t stitchboard-openclaw-test .
cd ..
ALLOW_SERVER_KEYS=1 npm run dev      # in one terminal
npm run try-openclaw                 # in another
```

The conversation is saved in `docs/OPENCLAW_TEST.md`.
