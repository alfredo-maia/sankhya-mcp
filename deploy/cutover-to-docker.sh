#!/usr/bin/env bash
# Cutover ÚNICO: do deploy systemd (JSON) para o stack Docker (Postgres).
# Rode como HERMES (não root): bash deploy/cutover-to-docker.sh
# Ele faz a parte sem privilégio e IMPRIME os comandos root que faltam.
set -euo pipefail

REPO="${SNKIA_REPO:-/home/hermes/sankhya_mcp}"
ENVFILE="$REPO/deploy/compose.env"
DATA_DIR="${PORTAL_DATA_DIR:-$REPO/portal/api/data}"
MCP_USER_SERVICE="${MCP_USER_SERVICE:-sankhya-mcp-gateway}"
PORTAL_SYS_SERVICE="${PORTAL_SYS_SERVICE:-snkia-portal}"

say() { echo -e "\n\033[1m$*\033[0m"; }

if [ "$(id -un)" = "root" ]; then echo "rode como hermes, não root"; exit 1; fi
[ -f "$ENVFILE" ] || { echo "Crie $ENVFILE a partir de deploy/compose.env.example (senha do Postgres)."; exit 1; }

# shellcheck disable=SC1090
set -a; source "$ENVFILE"; set +a

say "1/6 — parar serviços que seguram as portas 3400 (API) e 3107 (MCP)"
echo "  * MCP (serviço de usuário) — paro agora:"
systemctl --user stop "$MCP_USER_SERVICE" 2>/dev/null && echo "    parado." || echo "    (não estava rodando como user service)"
systemctl --user disable "$MCP_USER_SERVICE" 2>/dev/null || true
echo "  * API (serviço de sistema) — precisa de root. RODE:"
echo "      sudo systemctl stop $PORTAL_SYS_SERVICE && sudo systemctl disable $PORTAL_SYS_SERVICE"
read -r -p "  Já parou a API via sudo? [enter para continuar] " _

say "2/6 — subir só o Postgres do compose"
cd "$REPO"
docker compose --env-file "$ENVFILE" up -d postgres
for i in $(seq 1 40); do
  [ "$(docker compose --env-file "$ENVFILE" ps -q postgres | xargs -r docker inspect -f '{{.State.Health.Status}}')" = "healthy" ] && break
  sleep 1
done
echo "  postgres healthy."

say "3/6 — migrar os dados JSON -> Postgres (passo único)"
PORTAL_DATABASE_URL="postgres://${POSTGRES_USER:-portal}:${POSTGRES_PASSWORD}@127.0.0.1:${POSTGRES_PORT:-15433}/${POSTGRES_DB:-portal}" \
PORTAL_DATA_DIR="$DATA_DIR" \
node "$REPO/portal/api/scripts/migrate-json-to-pg.mjs"

say "4/6 — build e subir o stack completo"
docker compose --env-file "$ENVFILE" build
docker compose --env-file "$ENVFILE" up -d --remove-orphans
docker compose --env-file "$ENVFILE" ps

say "5/6 — health"
for i in $(seq 1 40); do curl -sf http://127.0.0.1:${PORTAL_API_PORT:-3400}/health >/dev/null 2>&1 && { echo "  API OK"; break; }; sleep 1; done
curl -sf http://127.0.0.1:${MCP_PORT:-3107}/health >/dev/null 2>&1 && echo "  MCP OK" || echo "  MCP ainda subindo (cheque: docker compose logs mcp)"

say "6/6 — ajustar o Caddy (root) para servir o Web via container"
cat <<EOF
  O Web agora é um container nginx em 127.0.0.1:${PORTAL_WEB_PORT:-3480}.
  No bloco snkia.aponta.cloud do /etc/caddy/Caddyfile, troque o 'handle' final
  (que usava root/file_server) por um reverse_proxy. Use o modelo pronto:

      deploy/caddy-snkia-docker.conf

  Depois:  sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
           sudo systemctl reload caddy

  (O /api continua em 127.0.0.1:3400 e o MCP em 3107 — mesmas portas.)
EOF
say "Cutover concluído na parte Docker. Faça o passo 6 e teste https://snkia.aponta.cloud"
