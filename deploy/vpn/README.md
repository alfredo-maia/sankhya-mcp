# Acesso a ERPs em LAN via túnel FortiGate SSL-VPN

Alguns clientes só expõem o Sankhya numa rede interna (ex.: SOCIAL em
`192.168.100.x`). O stack roda em Docker na nuvem, que **não alcança** esses IPs.
Este diretório sobe um túnel FortiGate SSL-VPN **no host** para que os
containers `mcp` e `portal-api` cheguem à LAN — **sem mudar o docker-compose**.

## Por que no host (e não num sidecar)
Os containers usam o host como gateway. Com o túnel no host +
`ip_forward` + `MASQUERADE` saindo por `ppp+`, o tráfego dos containers para a
LAN é encaminhado pelo túnel automaticamente. Um sidecar exigiria injetar rotas
dentro de cada container e dar-lhes `NET_ADMIN` — mais peça, mais risco, mesmo
resultado.

## Pré-requisito
VPN **sem 2FA/OTP** (confirmado). Com 2FA, o túnel não se mantém sozinho.

## Instalação (uma vez)
```bash
sudo bash deploy/vpn/setup-vpn-host.sh
```
Instala `openfortivpn`, liga `ip_forward`, põe o `MASQUERADE` e instala a unit
`sankhya-vpn@.service`. Não guarda nenhuma credencial.

## Por rede (ex.: social)
1. Credencial da VPN (NÃO é a do ERP/SUP), em arquivo só do host, chmod 600:
   ```bash
   sudo install -m 600 deploy/vpn/openfortivpn-social.conf.example \
        /etc/sankhya-vpn/social.conf
   sudo nano /etc/sankhya-vpn/social.conf
   ```
   Preencha `host`, `port`, `username`, `password` e o `trusted-cert` (rode uma
   vez `sudo openfortivpn host:port -u USER -p SENHA` para obtê-lo).
2. Suba o túnel:
   ```bash
   sudo systemctl enable --now sankhya-vpn@social
   systemctl status sankhya-vpn@social
   ip addr show ppp0
   ```
3. Prove o alcance de dentro de um container:
   ```bash
   docker exec snkia-mcp-1 sh -lc 'nc -zv 192.168.100.92 8180'
   ```
4. No portal → **Redes VPN**, cadastre a rede (mesmo rótulo `social-lan`,
   `gateway`, `subnets` ex. `192.168.100.0/24`, `probeTarget` ex.
   `192.168.100.92:8180`) e vincule os clientes LAN (campo "Rede VPN").

## Como o portal "enxerga" o túnel
O portal **não** sobe o túnel — isto é do host. Ele apenas **afere** o status
com um `connect` TCP ao `probeTarget` (um host:porta dentro da LAN):
- túnel up → `probeTarget` abre → status **up**, teste de conexão roda normal;
- túnel down → status **down**, e o **preflight** do teste de conexão
  **pula o login** (não tenta `MobileLoginSP.login`), evitando esgotar
  tentativas e **bloquear a conta** (ex.: SUP) por timeout.

## Segurança
- A credencial da VPN vive só em `/etc/sankhya-vpn/*.conf` (root, 600). Nunca no
  repositório, no portal nem no cofre.
- O `MASQUERADE` cobre apenas os ranges Docker (`172.16.0.0/12`) saindo por
  `ppp+`; não expõe a LAN para fora.
- Preferir sempre a **URL externa** do cliente quando existir (ex.: SOCIAL tem
  `api.socialdistribuidora.com.br`): a VPN só é necessária para endpoints que
  não têm exposição pública.

## Diagnóstico
| Sintoma | Causa provável |
|---|---|
| `gateway certificate validation failed` | falta `trusted-cert` no `.conf` |
| túnel sobe mas container não alcança | `ip_forward` ou `MASQUERADE` ausente → rode o setup |
| `ip addr show ppp0` vazio | credencial/porta erradas → `journalctl -u sankhya-vpn@social` |
| LAN não roteia | FortiGate não empurrou a rota → `set-routes = 1` no `.conf` |
