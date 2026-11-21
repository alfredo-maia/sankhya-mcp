#!/usr/bin/env bash
# Deploy do portal snkia a partir do runner self-hosted (usuário hermes).
# Espelha a main no diretório de produção, builda API+front, reinicia a API
# e publica o front. Projetado para precisar de UM só comando sudo
# (systemctl restart snkia-portal) — ver deploy/setup-host.sh.
set -euo pipefail

REPO="${SNKIA_REPO:-/home/hermes/sankhya_mcp}"
STATIC="${SNKIA_STATIC:-/usr/share/caddy/snkia}"
SERVICE="${SNKIA_SERVICE:-snkia-portal}"
HEALTH="${SNKIA_HEALTH:-http://127.0.0.1:3400/health}"
BRANCH="${SNKIA_BRANCH:-main}"

log() { echo "[$(date +%H:%M:%S)] $*"; }

log "== sincronizando $REPO com origin/$BRANCH =="
git -C "$REPO" fetch --prune origin
git -C "$REPO" checkout "$BRANCH"
git -C "$REPO" reset --hard "origin/$BRANCH"
log "HEAD agora: $(git -C "$REPO" rev-parse --short HEAD)"

log "== build da API =="
( cd "$REPO/portal/api" && npm ci --no-audit --no-fund && npm run build )

log "== build do front =="
( cd "$REPO/portal/web" && npm ci --no-audit --no-fund && npm run build )

log "== reiniciando serviço $SERVICE =="
sudo -n systemctl restart "$SERVICE"

log "== health check da API =="
ok=0
for i in $(seq 1 30); do
  if curl -sf "$HEALTH" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ "$ok" != "1" ]; then
  log "ERRO: API não respondeu em $HEALTH após restart. Veja: journalctl -u $SERVICE -n 50"
  exit 1
fi
log "API saudável."

log "== publicando front em $STATIC =="
mkdir -p "$STATIC"
# STATIC pertence ao hermes (ver setup-host.sh), então não precisa de sudo.
rsync -a --delete "$REPO/portal/web/dist/" "$STATIC/"
log "front publicado ($(ls -1 "$STATIC" | wc -l) itens na raiz)."

log "OK -> https://snkia.aponta.cloud"
