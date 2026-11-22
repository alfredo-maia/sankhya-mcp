#!/usr/bin/env bash
# Deploy do stack snkia (Docker) a partir do runner self-hosted (usuário hermes).
# Espelha a main, builda as imagens e sobe o compose. NÃO migra dados aqui:
# a migração JSON->Postgres é um passo ÚNICO de cutover (deploy/cutover-to-docker.sh).
set -euo pipefail

REPO="${SNKIA_REPO:-/home/hermes/sankhya_mcp}"
BRANCH="${SNKIA_BRANCH:-main}"
ENVFILE="${SNKIA_COMPOSE_ENV:-$REPO/deploy/compose.env}"
HEALTH="${SNKIA_HEALTH:-http://127.0.0.1:3400/health}"

log() { echo "[$(date +%H:%M:%S)] $*"; }

if [ ! -f "$ENVFILE" ]; then
  echo "ERRO: $ENVFILE não existe. Copie de deploy/compose.env.example e defina a senha do Postgres."
  exit 1
fi

log "== sincronizando $REPO com origin/$BRANCH =="
git -C "$REPO" fetch --prune origin
git -C "$REPO" checkout "$BRANCH"
git -C "$REPO" reset --hard "origin/$BRANCH"
log "HEAD: $(git -C "$REPO" rev-parse --short HEAD)"

cd "$REPO"
log "== build das imagens =="
docker compose --env-file "$ENVFILE" build

log "== subindo o stack =="
# --force-recreate: recria TODOS os containers numa só passada, garantindo que
# todos entrem na MESMA rede do compose. Sem isso, quando a rede é recriada mas
# um container antigo (ex.: postgres, que não muda) não é recriado, os containers
# novos podem subir órfãos de rede e falhar com "EAI_AGAIN postgres" (incidente
# 22/11). O postgres recriado não perde dados (volume nomeado) e o
# depends_on: service_healthy ordena o start.
docker compose --env-file "$ENVFILE" up -d --force-recreate --remove-orphans

log "== health check da API =="
ok=0
for i in $(seq 1 60); do
  if curl -sf "$HEALTH" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ "$ok" != "1" ]; then
  log "ERRO: API não respondeu em $HEALTH apos 60s."
  log "-- estado dos containers --"
  docker compose --env-file "$ENVFILE" ps || true
  log "-- rede de cada container (vazio = orfao de rede) --"
  for c in snkia-postgres-1 snkia-mcp-1 snkia-portal-api-1 snkia-portal-web-1; do
    echo "   $c -> $(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$c" 2>/dev/null)"
  done
  log "-- ultimos logs do portal-api --"
  docker compose --env-file "$ENVFILE" logs --tail 30 portal-api || true
  exit 1
fi

log "== estado dos serviços =="
docker compose --env-file "$ENVFILE" ps
log "OK -> https://snkia.aponta.cloud"
