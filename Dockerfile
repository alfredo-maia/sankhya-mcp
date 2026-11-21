# syntax=docker/dockerfile:1
# Servidor MCP (gateway HTTP) — Node puro, sem etapa de build.
#   deps (produção) -> runtime enxuto.
ARG NODE_VERSION=24-alpine

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    SANKHYA_HTTP_HOST=0.0.0.0
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# fonte do MCP (o .dockerignore exclui portal/, data/, .git, .env, etc.)
COPY . .
# dirs graváveis para cookies/sessão e logs
RUN mkdir -p /app/core/logs && chown -R node:node /app
USER node
EXPOSE 3107
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.SANKHYA_HTTP_PORT||3107)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "http-server.js"]
