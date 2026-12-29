# SPEC: gerente cadastra a própria VPN

**Situação:** issue #206. Ainda não entregue. Decisão do responsável em 29/12/2026: o gerente usa a VPN que criou ou a dos clientes a que tem acesso. As regras gerais estão em `206-perfil-gerente.md`.

Hoje o serviço de VPN aceita qualquer rota enviada pelo outro lado do túnel. Com o administrador como único a cadastrar, isso é aceitável. Uma VPN do gerente poderia anunciar o endereço do servidor de outra empresa e receber o tráfego dela, inclusive a senha.

### AC-01: a VPN do gerente não recebe tráfego de outra empresa
O túnel de uma VPN cadastrada por gerente só aceita rotas de rede interna que não alcancem o servidor de cliente fora do alcance dele, nem a rede do próprio servidor do portal. A conferência acontece antes de a rota valer.

**Prova:** `node tests/vpn-agent.test.js`

### AC-02: cadastro
O gerente cadastra VPN e edita e exclui só as que criou. Se um cliente fora do alcance passou a usar uma delas, só o administrador a muda.

**Prova:** `cd portal/api && npx jest gerente-rede-auditoria`

### AC-03: endereço de rede interna
No cliente do gerente, um endereço de rede interna exige uma VPN do alcance dele. Endereços do próprio servidor são recusados.

**Prova:** `cd portal/api && npx jest gerente-credencial`
