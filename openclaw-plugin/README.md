# Stitchboard flows for OpenClaw

Lets an OpenClaw agent list and run flows you published in Stitchboard.

```bash
npm install
npm run build
npm run validate
openclaw plugins install .
```

Needs Node 24.16 or newer, as OpenClaw does. Set `baseUrl` and your `flows` (name, id and key from the Publish window) in the plugin config.

When a flow waits for approval, the tool gives the agent the run id and stops. The agent cannot approve on your behalf.
