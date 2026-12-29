# SPEC: gerente vê só a rede, a auditoria e o MCP dele

**Situação:** issue #206, aprovada em 29/12/2026. Ainda não entregue. As regras gerais estão em `206-perfil-gerente.md`.

### AC-01: VPN, ativador e auditoria
O gerente vê e usa as VPNs que criou e as dos clientes do alcance dele. Edita e exclui só as que criou, não liga cliente a VPN de fora e não usa "desconectar todas". Auditoria e testes mostram só os clientes do alcance e as pessoas que ele criou, inclusive nos totais. O log de acesso à API continua só do administrador, porque mostra endereços e pessoas de todas as empresas.

**Prova:** `cd portal/api && npx jest gerente-rede-auditoria`

### AC-02: MCP e WhatsApp
Com login amplo, login de um cliente ou token, o gerente lista e seleciona só os clientes do alcance. Retirado o acesso, a chamada seguinte é recusada, mesmo com a sessão aberta.

**Prova:** `node tests/e2e/tenant-isolation.e2e.js`

### AC-03: nenhuma rota esquecida
Um teste percorre todas as rotas do portal com dois gerentes e um administrador. Rota nova sem regra declarada para o gerente reprova o teste.

**Prova:** `cd portal/api && npx jest gerente-rotas`
