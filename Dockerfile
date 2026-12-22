# syntax=docker/dockerfile:1
# Servidor MCP (gateway HTTP) — Node puro, sem etapa de build.
#   deps (produção) -> runtime enxuto.
ARG NODE_VERSION=24-alpine

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# JADX (mge_modulo_descompilar_jar) com um Java só dele: precisa de Java 11+, e o do sistema
# segue sendo o 8 do validador. jlink leva só os módulos usados.
FROM eclipse-temurin:21-jdk-alpine AS jadx
ADD --checksum=sha256:545ea2be9c242511bc145755cf4bda2485ade42966e096f8b4d3da2a230e8974 \
    https://github.com/skylot/jadx/releases/download/v1.5.6/jadx-1.5.6.zip /tmp/jadx.zip
RUN mkdir -p /opt/jadx \
 && unzip -q /tmp/jadx.zip -d /tmp/jadx \
 && mv /tmp/jadx/lib/jadx-1.5.6-all.jar /opt/jadx/jadx.jar \
 && mv /tmp/jadx/LICENSE /opt/jadx/LICENSE \
 && chmod -R a+rX /opt/jadx \
 && jlink --add-modules java.base,java.desktop,java.logging,java.management,java.naming,java.sql,java.xml,jdk.unsupported,jdk.zipfs \
      --strip-debug --no-header-files --no-man-pages --output /opt/jadx/jre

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
COPY --from=jadx /opt/jadx /opt/jadx
USER node
EXPOSE 3107
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.SANKHYA_HTTP_PORT||3107)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "http-server.js"]
