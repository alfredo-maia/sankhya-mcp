# SPEC: perfil gerente administra só o que é dele

**Situação:** issue #206. Pedido e decisões do responsável em 29/12/2026. SPEC aprovada em 29/12/2026. Este arquivo é o contrato da primeira entrega.

> **Mudou na #215:** `admin` passou a se chamar Master e `gerente`, Administrador, que agora administra todas as pessoas, clientes e VPNs, menos os Masters e os Clientes Especiais. Onde este arquivo limita o gerente ao que ele cadastrou, vale `215-perfil-master.md`.

> **Mudou na #213:** o gerente alcança todos os clientes, menos os especiais. “Fora do alcance” passou a ser o cliente especial, e as linhas de cliente recebido abaixo não valem mais. Veja `213-cliente-especial.md`.

O gerente trabalha como o administrador, mas só enxerga os clientes que cadastrou (**próprios**) e os que o administrador liberou (**recebidos**). Os clientes atuais ficam com o administrador, que continua vendo tudo.

| | Administrador | Gerente, cliente próprio | Gerente, cliente recebido |
|---|---|---|---|
| Ver e usar | sim | sim | sim, até o acesso recebido |
| Editar | sim | sim | sim, se recebeu escrita |
| Conceder e retirar acesso | sim | sim | não |
| Excluir | sim | sim | não |

## Como funciona
Cliente, usuário e VPN passam a guardar quem os criou (`createdBy`). Sem esse dado, o dono é o administrador. Ao cadastrar um cliente, o gerente recebe a concessão de escrita dele. No MCP, no WhatsApp, nas consultas e na memória ele segue a regra que já vale para quem não é administrador: só entra com concessão. O alcance é conferido no servidor; a tela só esconde.

### AC-01: cliente fora do alcance não existe para o gerente
Listar, abrir, editar, testar, excluir e ler histórico, receitas, caderno e número de WhatsApp respondem "não encontrado", igual a um código inventado. Vale para os clientes atuais e para os que o administrador cadastrar depois.

**Prova:** `cd portal/api && npx jest gerente-clientes`

### AC-02: editar não expõe a senha guardada
Para o gerente, trocar o endereço do Sankhya, o tipo de conexão, a VPN ou os nós do ativador exige informar as credenciais de novo. Sem isso, ele apontaria um cliente recebido para um servidor dele e receberia a senha no teste de conexão. Se a gravação for interrompida no meio, o cliente fica sem credencial e basta salvar de novo: a senha de um servidor nunca fica com o endereço do outro. Para o administrador, continua como hoje. A resposta nunca traz credencial.

**Prova:** `cd portal/api && npx jest gerente-credencial`

### AC-03: usuários
O gerente cria operador e leitor, e vê e altera só quem ele criou. Não cria nem altera gerente ou administrador. Se o administrador der a essa pessoa acesso a um cliente fora do alcance do gerente, ele deixa de poder trocar a senha, zerar o segundo fator, mudar o telefone do WhatsApp e excluir: senão entraria como ela. Quem o administrador desativou, só ele reativa. Ele também não fica sabendo de qual cliente se trata.

**Prova:** `cd portal/api && npx jest gerente-usuarios`

### AC-04: concessões e tokens
O gerente concede e retira acesso só para quem criou, em qualquer cliente do alcance dele (#213). Concessão feita pelo administrador ele não retira. Gera token para si, só com clientes do alcance dele, e o token perde o cliente no momento em que a concessão é retirada.

**Prova:** `cd portal/api && npx jest gerente-concessoes`

### AC-05: segurança do cliente
Substituído pela #213: o gerente também muda a segurança dos clientes que não são especiais.

**Prova:** `cd portal/api && npx jest gerente-seguranca`

## Entregas
1. Esta: dono do cadastro, clientes, credenciais, usuários, concessões e tokens.
2. Ver e testar VPN, auditoria e MCP: `206-perfil-gerente-rede.md`.
3. Cadastrar a própria VPN: `206-perfil-gerente-vpn.md`.
4. Telas e liberação do perfil: `206-perfil-gerente-telas.md`.

O portal só aceita criar um gerente na última. Até lá, nada muda para quem usa.

## Limites aceitos
- Nome de usuário e número de WhatsApp são únicos no sistema: ao repetir um, o gerente descobre que está em uso, mas não por quem.
- O endereço curto da página da empresa é único: um nome repetido ganha "-2", o que indica que já existe outro igual.
- Se o gerente for desativado, os clientes e usuários dele continuam ativos e ficam com o administrador.
