# SPEC: gerente vê só a rede, a auditoria e o MCP dele

**Situação:** issue #206, aprovada em 29/12/2026. Este arquivo é o contrato da segunda entrega. As regras gerais estão em `206-perfil-gerente.md`.

> **Mudou na #215:** `admin` passou a se chamar Master e `gerente`, Administrador, que agora administra todas as pessoas, clientes e VPNs, menos os Masters e os Clientes Especiais. Onde este arquivo limita o gerente ao que ele cadastrou, vale `215-perfil-master.md`.

### AC-01: VPN e auditoria
O gerente vê e testa as VPNs dos clientes do alcance dele, sem as anotações do administrador nem o nome da VPN de outra empresa. Se outra empresa também usa a VPN, testar não reinicia a conexão já pedida, seja qual for o estado dela, e desconectar é recusado. Cadastrar, editar, excluir e "desconectar todas" continuam só do administrador nesta entrega. Auditoria e testes mostram só os clientes do alcance e as pessoas que ele criou, inclusive nos totais. O log de acesso à API continua só do administrador, porque mostra endereços e pessoas de todas as empresas.

**Prova:** `cd portal/api && npx jest gerente-rede-auditoria`

### AC-02: MCP
Com login amplo, login de um cliente ou token, o gerente lista e seleciona só os clientes do alcance. Retirado o acesso, as chamadas são recusadas em até 3 segundos, mesmo com a sessão aberta e na configuração padrão. Antes era até 1 minuto, para todos os perfis.

**Prova:** `cd portal/api && npm run build && cd ../.. && node tests/e2e/tenant-isolation.e2e.js && node tests/revogacao-prazo.test.js`

### AC-03: nenhuma rota esquecida
Um teste percorre todas as rotas do portal com dois gerentes e um administrador. Rota nova sem regra declarada para o gerente reprova o teste.

**Prova:** `cd portal/api && npx jest gerente-rotas`

### AC-04: edições simultâneas do mesmo cliente
Duas pessoas salvando o mesmo cliente no mesmo instante não desfazem a mudança uma da outra, e a senha de uma nunca fica com o endereço da outra. Nas telas, que enviam o formulário inteiro, quem salva depois é avisado de que o cliente mudou, e nada dele é gravado. Mexer na senha ou no servidor exige a versão do cliente que a pessoa abriu. Se o portal cair no meio de uma troca de endereço e senha, o cliente fica sem credencial, nunca com a senha de um servidor no outro. Quem conecta no ERP (MCP, testes do portal) lê endereço e senha do mesmo momento. Vale para um servidor do portal, como é hoje.

**Prova:** `cd portal/api && npx jest edicoes-simultaneas`

## Limites aceitos
- **Portal fora do ar (AC-02):** sem resposta do portal, o MCP mantém as sessões já abertas, para uma falha do portal não parar todos os clientes. Quem perdeu o acesso logo antes da queda pode continuar até o portal voltar. Já era assim antes desta entrega. Aceito pelo responsável em 29/12/2026.

## Fica para a entrega da VPN própria
O gerente cadastrar VPN depende de duas proteções que ainda não existem, em `206-perfil-gerente-vpn.md`. O perfil só é liberado depois dela.
