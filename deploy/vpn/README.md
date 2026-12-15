# VPN FortiGate para ERPs em LAN: uma VPN por vez

Alguns clientes só expõem o Sankhya na rede interna (ex.: `192.168.100.x`). O
serviço **`vpn-agent`** (no `docker-compose.yml`) mantém no servidor **uma** VPN
FortiGate SSL-VPN por vez, a que o admin escolher no portal.

## Como funciona
1. No portal → **Redes VPN** (só admin), cadastre a rede: nome, gateway
   (`host:porta`), usuário, senha e, se quiser, o certificado (`trusted-cert`).
   **Não precisa informar a rede interna**: as rotas vêm do próprio FortiGate.
   A senha fica cifrada no cofre do portal e nunca volta para a tela.
2. Clique em **Testar**. O portal marca a rede como ativa; o `vpn-agent` derruba
   o túnel que estiver de pé e sobe este. Em até ~30 s a tela mostra o resultado:
   conectada (com as rotas recebidas), senha recusada, certificado diferente ou
   gateway sem resposta.
3. No cadastro do cliente, escolha a **Rede VPN** dele. O MCP só faz login no ERP
   do cliente se a VPN dele for a ativa; se não for, responde que a VPN precisa
   ser ativada (e não manda a senha para a LAN de outro cliente com a mesma faixa).
4. **Desconectar** derruba o túnel.

## Detalhes do agente
- `network_mode: host` + `privileged` + `/dev/ppp`: as rotas do FortiGate valem
  para o servidor inteiro, e os containers chegam à LAN pelo encaminhamento do host.
- Fala com o portal por `http://127.0.0.1:3400/internal/vpn/*` com a
  `PORTAL_INTERNAL_KEY` (em `deploy/vpn-agent.env`, fora do git; modelo em
  `deploy/vpn-agent.env.example`).
- A configuração do openfortivpn só existe em `/run/vpn-agent` (tmpfs, 600)
  enquanto o túnel está de pé. DNS do túnel não é aplicado.
- Reconecta sozinho com espera crescente (5 s até 15 min). Depois de **3 senhas
  recusadas seguidas** para de tentar (evita bloqueio do usuário no FortiGate)
  até alguém clicar em Testar de novo. Certificado diferente também para e
  mostra o hash a cadastrar.
- Se já existir outra VPN conectada fora do portal (interface `ppp*`, ex.: um
  container manual), o agente não sobe a dele e avisa na tela.

## Diagnóstico
```bash
docker compose --env-file deploy/compose.env logs --tail 50 vpn-agent
ip -o link show | grep ppp
ip route | grep ppp
```
