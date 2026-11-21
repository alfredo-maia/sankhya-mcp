#!/usr/bin/env bash
# Prepara o host para o CD rodar como 'hermes' com o mínimo de privilégio.
# Rode UMA vez: sudo bash /home/hermes/sankhya_mcp/deploy/setup-host.sh
#
# O que faz:
#  1) Dá o diretório estático do Caddy ao hermes (deploy publica o front sem sudo).
#  2) Permite ao hermes reiniciar só o serviço snkia-portal via sudo SEM senha.
# Nada além disso é concedido.
set -euo pipefail

STATIC="${SNKIA_STATIC:-/usr/share/caddy/snkia}"
RUN_USER="${SNKIA_USER:-hermes}"
SERVICE="${SNKIA_SERVICE:-snkia-portal}"
SUDOERS=/etc/sudoers.d/snkia-deploy

if [ "$(id -u)" != "0" ]; then echo "rode com sudo"; exit 1; fi

echo "== 1) dono do estático ($STATIC) -> $RUN_USER =="
mkdir -p "$STATIC"
chown -R "$RUN_USER":"$RUN_USER" "$STATIC"
chmod -R a+rX "$STATIC"   # Caddy (outro usuário) só precisa ler

echo "== 2) sudoers: $RUN_USER pode reiniciar só $SERVICE sem senha =="
# Caminho absoluto do systemctl (evita PATH hijack).
SYSTEMCTL="$(command -v systemctl)"
cat > "$SUDOERS" <<EOF
# Gerado por deploy/setup-host.sh — privilégio mínimo para o CD do snkia.
$RUN_USER ALL=(root) NOPASSWD: $SYSTEMCTL restart $SERVICE
EOF
chmod 0440 "$SUDOERS"
visudo -cf "$SUDOERS"   # valida; aborta se inválido

echo "OK. Teste como $RUN_USER:  sudo -n $SYSTEMCTL restart $SERVICE"
