#!/usr/bin/env bash
#
# consolidate-memory.sh — GATILHO de consolidação de memória por empresa (P5).
#
# Para cada cliente com a feature de memória habilitada, dispara o endpoint
# INTERNO de manutenção do portal-api:
#
#     POST ${PORTAL_URL}/internal/memory/consolidate
#     Header: X-Internal-Key: ${PORTAL_INTERNAL_KEY}
#     Body:   {"clientId":"<uuid>"}
#
# Esse endpoint manda o ai-memory compilar as observações do time em páginas
# duráveis (memory_consolidate) e propor lições (memory_auto_improve), usando o
# ROOT token do ai-memory no servidor. É best-effort e idempotente: rodar de novo
# apenas recompila o que já existe. DESLIGADO por default — se o ai-memory não
# estiver configurado, ou a empresa não tiver features.memory.enabled=true, o
# endpoint responde 200 com {"ok":false,"skipped":...} e nada acontece.
#
# USO (vai no cron do HOST, ex.: diário de madrugada):
#
#   # 1) Lista explícita de clientIds por argumento (não precisa do Postgres):
#   deploy/consolidate-memory.sh <clientId> [<clientId> ...]
#
#   # 2) Sem argumentos: descobre as empresas habilitadas no Postgres
#   #    (coleção `clients` em store_docs, features.memory.enabled=true):
#   deploy/consolidate-memory.sh
#
# Variáveis de ambiente:
#   PORTAL_URL           base do portal-api (default http://portal-api:3400)
#   PORTAL_INTERNAL_KEY  (OBRIGATÓRIA) chave de serviço X-Internal-Key
#   Descoberta no modo (2), uma destas:
#     DATABASE_URL / PORTAL_DATABASE_URL  string de conexão do psql; OU
#     PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE  (padrão libpq); OU
#     COMPOSE_PG_SERVICE   nome do serviço de Postgres no docker compose
#                          (default: postgres) — usa `docker compose exec`.
#
# Exemplo de crontab (host):
#   # consolida a memória de todas as empresas habilitadas, 03:17 todo dia
#   17 3 * * *  PORTAL_INTERNAL_KEY=... /opt/snkia/deploy/consolidate-memory.sh >> /var/log/snkia-consolidate.log 2>&1
#
set -euo pipefail

PORTAL_URL="${PORTAL_URL:-http://portal-api:3400}"
PORTAL_URL="${PORTAL_URL%/}"
COMPOSE_PG_SERVICE="${COMPOSE_PG_SERVICE:-postgres}"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

if [[ -z "${PORTAL_INTERNAL_KEY:-}" ]]; then
  log "ERRO: PORTAL_INTERNAL_KEY não definida (necessária para o X-Internal-Key)."
  exit 2
fi

# SQL que lista os clientIds com memória habilitada. doc->>'id' é o UUID do
# cliente (mesma régua usada pelos endpoints). Coleção `clients` em store_docs.
readonly ENABLED_SQL="SELECT doc->>'id' FROM store_docs WHERE collection='clients' AND doc->'features'->'memory'->>'enabled'='true';"

# Descobre os clientIds habilitados consultando o Postgres. Tenta, em ordem:
#  1) psql local com DATABASE_URL/PORTAL_DATABASE_URL ou variáveis PG*;
#  2) `docker compose exec` no serviço de Postgres (ambiente Docker do deploy).
discover_enabled() {
  local conn="${DATABASE_URL:-${PORTAL_DATABASE_URL:-}}"
  if command -v psql >/dev/null 2>&1 && { [[ -n "$conn" ]] || [[ -n "${PGHOST:-}" ]]; }; then
    if [[ -n "$conn" ]]; then
      psql "$conn" -At -c "$ENABLED_SQL"
    else
      psql -At -c "$ENABLED_SQL"
    fi
    return
  fi
  if command -v docker >/dev/null 2>&1; then
    # Usa as credenciais do próprio container (POSTGRES_USER/DB do ambiente).
    docker compose exec -T "$COMPOSE_PG_SERVICE" \
      sh -lc 'psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" -At -c "'"$ENABLED_SQL"'"'
    return
  fi
  log "ERRO: sem psql (com DATABASE_URL/PG*) nem docker para descobrir as empresas."
  log "      Passe os clientIds como argumentos: $0 <clientId> [<clientId> ...]"
  exit 3
}

# clientIds: dos argumentos (modo 1) ou do Postgres (modo 2).
CLIENT_IDS=()
if [[ $# -gt 0 ]]; then
  CLIENT_IDS=("$@")
else
  log "descobrindo empresas com memória habilitada no Postgres..."
  while IFS= read -r line; do
    line="${line//[[:space:]]/}"
    [[ -n "$line" ]] && CLIENT_IDS+=("$line")
  done < <(discover_enabled)
fi

if [[ ${#CLIENT_IDS[@]} -eq 0 ]]; then
  log "nenhuma empresa para consolidar; nada a fazer."
  exit 0
fi

log "consolidando memória de ${#CLIENT_IDS[@]} empresa(s) via ${PORTAL_URL}"
rc=0
for cid in "${CLIENT_IDS[@]}"; do
  # --fail-with-body: corpo preservado no erro; o endpoint sempre responde 200
  # (best-effort), então falha aqui = rede/infra, não regra de negócio.
  body="$(curl -sS --fail-with-body \
    --max-time 120 \
    -X POST "${PORTAL_URL}/internal/memory/consolidate" \
    -H 'Content-Type: application/json' \
    -H "X-Internal-Key: ${PORTAL_INTERNAL_KEY}" \
    --data "{\"clientId\":\"${cid}\"}")" && status=ok || status=fail
  if [[ "$status" == ok ]]; then
    log "  ${cid}: ${body}"
  else
    log "  ${cid}: FALHA ao chamar o portal-api: ${body}"
    rc=1
  fi
done

log "consolidação concluída (rc=${rc})."
exit "$rc"
