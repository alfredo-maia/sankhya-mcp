# SPEC: perfil gerente administra só o que é dele

**Situação:** issue #206. Pedido e decisões do responsável em 29/12/2026. Aguarda aprovação antes do código.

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
Trocar o endereço do Sankhya ou o tipo de conexão de um cliente exige informar as credenciais de novo. Sem isso, o gerente apontaria um cliente recebido para um servidor dele e receberia a senha no teste de conexão. A resposta nunca traz credencial.

**Prova:** `cd portal/api && npx jest gerente-credencial`

### AC-03: usuários
O gerente cria operador e leitor, e vê e altera só quem ele criou. Não cria nem altera gerente ou administrador. Se o administrador der a essa pessoa acesso a um cliente fora do alcance do gerente, ele deixa de poder trocar a senha, zerar o segundo fator e excluir: senão entraria como ela. Ele também não fica sabendo de qual cliente se trata.

**Prova:** `cd portal/api && npx jest gerente-usuarios`

### AC-04: concessões e tokens
O gerente concede e retira acesso só em cliente próprio e só para quem criou. Concessão feita pelo administrador ele não retira. Gera token para si, só com clientes do alcance dele, e o token perde o cliente no momento em que a concessão é retirada.

**Prova:** `cd portal/api && npx jest gerente-concessoes`

### AC-05: VPN, ativador e auditoria
O gerente vê e usa as VPNs que criou e as dos clientes do alcance dele. Edita e exclui só as que criou, não liga cliente a VPN de fora e não usa "desconectar todas". Auditoria e testes mostram só os clientes do alcance e as pessoas que ele criou, inclusive nos totais. O log de acesso à API continua só do administrador, porque mostra endereços e pessoas de todas as empresas.

**Prova:** `cd portal/api && npx jest gerente-rede-auditoria`

### AC-06: MCP e WhatsApp
Com login amplo, login de um cliente ou token, o gerente lista e seleciona só os clientes do alcance. Retirado o acesso, a chamada seguinte é recusada, mesmo com a sessão aberta.

**Prova:** `node tests/e2e/tenant-isolation.e2e.js`

### AC-07: nenhuma rota esquecida
Um teste percorre todas as rotas do portal com dois gerentes e um administrador. Rota nova sem regra declarada para o gerente reprova o teste.

**Prova:** `cd portal/api && npx jest gerente-rotas`

### AC-08: telas
O menu do gerente traz Clientes, Integrações, Usuários, VPN, Ativador e Segurança, só com o que é dele e sem botão que o servidor recusaria. O administrador vê quem cadastrou cada cliente. Administrador, operador e leitor continuam como hoje.

**Prova:** `cd portal/web && npm test -- gerente`

## Entregas
1. Dono do cadastro, clientes, credenciais, usuários, concessões e tokens (AC-01 a AC-04).
2. VPN, ativador, auditoria, MCP e WhatsApp (AC-05 a AC-07).
3. Telas e liberação do perfil (AC-08). O portal web ainda não tem testes: esta entrega cria o comando `npm test` dele e o inclui no CI.

O portal só aceita criar um gerente na terceira. Até lá, nada muda para quem usa.

## Limites aceitos
- Nome de usuário e número de WhatsApp são únicos no sistema: ao repetir um, o gerente descobre que está em uso, mas não por quem.
- Não há troca de perfil de usuário existente. Para virar gerente, a pessoa recebe um cadastro novo, feito pelo administrador.
- Se o gerente for desativado, os clientes e usuários dele continuam ativos e ficam com o administrador.
