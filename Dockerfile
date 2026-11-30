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
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
# fonte do MCP (o .dockerignore exclui portal/, data/, .git, .env, etc.)
COPY --chown=node:node . .
# dirs graváveis para cookies/sessão e logs. O dono dos CONTEÚDOS já vem de
# `--chown` acima; aqui só garantimos o dono dos diretórios WORKDIR/novos
# (não-recursivo, instantâneo) — um `chown -R /app` recursa o node_modules
# inteiro e, sob carga do host, estourava o timeout do job de CD.
RUN mkdir -p /app/core/logs && chown node:node /app /app/core /app/core/logs
# JRE do validador do ativador (core/module-activation.js -> ArchiveChecks): confere
# ZIP/CRC e as classes do JAR ANTES da gravação gerenciada. Sem java na imagem,
# todo upload gerenciado parava em "validador Java indisponível" (desde a ida
# do gateway do host para o Docker). Java 8, o mesmo do ERP Sankhya (classe 52).
RUN apk add --no-cache openjdk8-jre-base
USER node
EXPOSE 3107
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.SANKHYA_HTTP_PORT||3107)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "http-server.js"]
