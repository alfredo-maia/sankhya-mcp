# syntax=docker/dockerfile:1
# Assistente Sankhya no WhatsApp: Node + Claude Code CLI (claude -p), sem porta exposta.
# Debian slim (glibc): o binário nativo do Claude Code não roda em musl/alpine.
ARG NODE_VERSION=24-bookworm-slim
FROM node:${NODE_VERSION}
ENV NODE_ENV=production \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
ARG CLAUDE_CODE_VERSION=2.1.333
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && npm cache clean --force
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
# /data: estado da conversa e config do MCP por vínculo (volume nomeado); HOME do Claude.
RUN mkdir -p /data && chown node:node /data
USER node
CMD ["node", "src/index.js"]
