#!/usr/bin/env bash
# Prepara o HOST para que os containers Docker (mcp, portal-api) alcancem a LAN
# de um cliente através de um túnel FortiGate SSL-VPN mantido pelo próprio host.
#
# Rode UMA vez (idempotente):  sudo bash deploy/vpn/setup-vpn-host.sh
# Depois, por rede, crie /etc/sankhya-vpn/<rede>.conf e habilite o serviço:
#   sudo systemctl enable --now sankhya-vpn@<rede>
#
# O que faz (e SÓ isto):
#  1) Instala openfortivpn e persistência de iptables.
#  2) Liga net.ipv4.ip_forward (drop-in sysctl).
#  3) Adiciona MASQUERADE para tráfego dos ranges Docker saindo por ppp+.
#  4) Instala a unit template sankhya-vpn@.service.
# NÃO coloca credencial nenhuma: o .conf por rede é criado por você à parte.
set -euo pipefail

if [ "$(id -u)" != "0" ]; then echo "rode com sudo"; exit 1; fi

HERE="$(cd "$(dirname "$0")" && pwd)"
# Ranges privados que o Docker usa para suas bridges (cobre a rede do compose).
DOCKER_NETS="${DOCKER_NETS:-172.16.0.0/12}"

echo "== 1) pacotes (openfortivpn + iptables-persistent) =="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq openfortivpn iptables-persistent >/dev/null

echo "== 2) ip_forward persistente =="
cat > /etc/sysctl.d/99-sankhya-vpn.conf <<EOF
# Encaminhamento para os containers Docker alcançarem a LAN via túnel VPN.
net.ipv4.ip_forward=1
EOF
sysctl --system >/dev/null

echo "== 3) MASQUERADE dos ranges Docker ($DOCKER_NETS) saindo por ppp+ =="
# ppp+ = qualquer interface ppp (vale pra ppp0/ppp1 e sobrevive a reconexão).
if ! iptables -t nat -C POSTROUTING -s "$DOCKER_NETS" -o ppp+ -j MASQUERADE 2>/dev/null; then
  iptables -t nat -A POSTROUTING -s "$DOCKER_NETS" -o ppp+ -j MASQUERADE
  echo "   regra adicionada."
else
  echo "   regra já existente."
fi
# Persiste as regras (sobrevive a reboot).
netfilter-persistent save >/dev/null 2>&1 || iptables-save > /etc/iptables/rules.v4

echo "== 4) unit template sankhya-vpn@.service =="
install -m 644 "$HERE/sankhya-vpn@.service" /etc/systemd/system/sankhya-vpn@.service
systemctl daemon-reload
install -d -m 700 /etc/sankhya-vpn

cat <<'TXT'

OK. Host pronto. Próximos passos POR REDE (ex.: social):
  1) sudo install -m 600 deploy/vpn/openfortivpn-social.conf.example \
       /etc/sankhya-vpn/social.conf
     sudo nano /etc/sankhya-vpn/social.conf     # preencher host/porta/user/senha/trusted-cert
  2) sudo systemctl enable --now sankhya-vpn@social
  3) Verificar o túnel:
       systemctl status sankhya-vpn@social
       ip addr show ppp0            # deve existir com IP
     Teste de dentro de um container:
       docker exec snkia-mcp-1 sh -lc 'nc -zv 192.168.100.92 8180'
  4) No portal (aba "Redes VPN"), cadastre a rede com o mesmo rótulo e o
     probeTarget (ex.: 192.168.100.92:8180). O status "up/down" passa a
     refletir o túnel, e o teste de conexão dos clientes LAN deixa de dar
     timeout quando o túnel estiver de pé.
TXT
