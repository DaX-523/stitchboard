# A throwaway OpenClaw with only the Stitchboard plugin. Nothing from your own OpenClaw is mounted or read.
# Build it from the openclaw-plugin folder: docker build -f docker/Dockerfile -t stitchboard-openclaw-test .
FROM node:24-bookworm AS openclaw
ARG OPENCLAW_VERSION=2026.12.19
RUN npm install --global --no-audit --no-fund openclaw@${OPENCLAW_VERSION}
USER node
WORKDIR /home/node

FROM openclaw AS plugin
COPY --chown=node:node package.json tsconfig.json openclaw.plugin.json README.md plugin/
COPY --chown=node:node src plugin/src
# This image already has openclaw, so it is linked instead of downloaded a second time.
RUN cd plugin && cp package.json /tmp/package.json \
  && npm pkg delete devDependencies peerDependencies \
  && npm install --no-audit --no-fund --no-save typescript@^7.1.2 @types/node@^24.0.0 \
  && cp /tmp/package.json package.json && ln -s /usr/local/lib/node_modules/openclaw node_modules/openclaw \
  && npm run build && npm run validate && npm pack --silent

FROM openclaw
COPY --from=plugin /home/node/plugin/openclaw-stitchboard-flows-*.tgz plugin.tgz
RUN openclaw plugins install npm-pack:./plugin.tgz --force --accept-capabilities \
  && openclaw plugins disable skill-workshop && mkdir -p workspace
CMD ["openclaw", "gateway", "run"]
