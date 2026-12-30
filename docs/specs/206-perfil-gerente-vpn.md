# SPEC: gerente cadastra a própria VPN

**Situação:** issue #206. Decisões do responsável em 29/12/2026: o gerente usa a VPN que criou ou a dos clientes a que tem acesso, e a VPN dele só conecta depois que o administrador aprova. As regras gerais estão em `206-perfil-gerente.md`.

> **Mudou na #215:** `admin` passou a se chamar Master e `gerente`, Administrador, que agora administra todas as pessoas, clientes e VPNs, menos os Masters e os Clientes Especiais. Onde este arquivo limita o gerente ao que ele cadastrou, vale `215-perfil-master.md`.

A VPN entra na rede do servidor inteiro. Com o administrador como único a cadastrar, isso é aceitável. Uma VPN do gerente poderia receber o tráfego de outra empresa, então passa pela mesma conferência.

### AC-01: aprovação
A VPN cadastrada pelo gerente nasce aguardando aprovação e não conecta. Só o administrador aprova. Se o gerente mudar o endereço, o tipo, o usuário, a senha ou o certificado, ou religar uma VPN desligada, ela desconecta e volta a aguardar. Mudar o nome ou a observação não pede nova aprovação. A aprovação vale para o que o administrador viu: se a VPN mudou depois que a tela abriu, ele precisa conferir de novo. As VPNs do administrador continuam como hoje. Se o portal cair no meio de um salvamento, a VPN não conecta nem pode ser aprovada até o usuário e a senha serem informados de novo. Cadastro, mudança, aprovação e exclusão ficam na auditoria.

**Prova:** `cd portal/api && npx jest gerente-vpn`

### AC-02: cadastro
O gerente cadastra VPN e edita e exclui só as que criou. Se um cliente fora do alcance passou a usar uma delas, só o administrador a muda.

**Prova:** `cd portal/api && npx jest gerente-vpn gerente-rotas gerente-rede-auditoria`

### AC-03: endereço do cliente
No cliente do gerente, os endereços do próprio servidor são recusados (se o portal não consegue conferir quais são, recusa também), e um endereço de rede interna só é aceito se a VPN do cliente estiver conectada e alcançar esse endereço. Endereço IPv6 não é aceito, porque o portal não enxerga os do próprio servidor; um nome que também tem IPv4 vale por ele enquanto o portal não tiver IPv6 (é o caso hoje); se tiver, o nome também é recusado, porque a conexão poderia sair pelo IPv6. Vale também para um nome de site que aponta para dentro, para os nós do ativador e para localizar botões. A conferência é feita ao salvar e de novo toda vez que o portal entrega a senha (teste, vínculo e sessão do MCP). A conferência vale enquanto o endereço for o que o gerente escreveu: só deixa de valer se o administrador trocar o endereço. Se o servidor do ERP mandar para outro servidor, o portal e o MCP não vão atrás com a senha nem com a sessão; isso vale para todos os clientes. No mais, para o cliente cadastrado pelo administrador nada muda.

**Prova:** `cd portal/api && npx jest gerente-destino gerente-credencial mesmo-servidor`

**Prova:** `node tests/redirecionamento-erp.test.js`

### AC-04: telas
O gerente cadastra, edita e exclui as VPNs dele e vê quando uma aguarda aprovação. O administrador vê quem cadastrou e aprova, com confirmação.

**Prova:** `cd portal/web && npm test -- vpn`

## Limites aceitos
- Depois de aprovada, as rotas são as que o FortiGate enviar, como nas VPNs do administrador. O serviço continua recusando rota que se sobreponha à de outra VPN conectada.
- O nome do servidor é conferido quando a sessão do MCP abre. Se ele mudar de endereço durante uma sessão aberta, a mudança só é vista na próxima.
