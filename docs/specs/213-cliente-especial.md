# SPEC: cliente especial, e gerente em todos os outros

**Situação:** issue #213. Pedido do responsável em 30/12/2026. Substitui, na #206, a regra em que o gerente só via os clientes que cadastrou ou recebeu.

> **Mudou na #215:** `admin` passou a se chamar Master e `gerente`, Administrador, que agora administra todas as pessoas, clientes e VPNs, menos os Masters e os Clientes Especiais. Onde este arquivo limita o gerente ao que ele cadastrou, vale `215-perfil-master.md`.

O administrador marca no cadastro os clientes **especiais**. O especial existe só para os administradores. Todos os outros clientes, atuais e futuros, o gerente vê, usa e edita sem precisar de liberação.

| | Administrador | Gerente | Operador e leitor |
|---|---|---|---|
| Cliente comum | tudo | ver, usar, editar, segurança e dar acesso à própria equipe | conforme a concessão |
| Cliente especial | tudo | não existe | não existe, mesmo com concessão |

## Como funciona
O acesso que vale é calculado num lugar só (`GrantsService`), a partir da marca, do perfil e das concessões, a cada consulta. Portal, MCP, WhatsApp, consultas, memória e tokens usam essa conta. As concessões gravadas ficam guardadas: ao desmarcar, quem tinha acesso volta a ter.

### AC-01: o especial não existe para quem não é administrador
Some na hora para gerente, operador e leitor, mesmo com concessão ou token. Na sessão do MCP já aberta, em até 3 segundos, o prazo que já vale para qualquer acesso retirado. No portal responde igual a um código inventado; no MCP, acesso negado. O nome também não aparece em listas, VPNs, auditoria, no número de WhatsApp compartilhado, no token criado pelo login do WhatsApp nem no histórico do que a pessoa já consultou nele. O administrador continua vendo e usando.

**Prova:** `cd portal/api && npx jest cliente-especial gerente-clientes gerente-rotas gerente-rede-auditoria gerente-vpn`
**Prova:** `cd portal/api && npm run build && cd ../.. && node tests/e2e/tenant-isolation.e2e.js`

### AC-02: o gerente trabalha nos demais como o administrador
Edita qualquer cliente que não é especial, inclusive a segurança, e dá e retira acesso de operadores e leitores que ele criou.

**Prova:** `cd portal/api && npx jest gerente-clientes gerente-concessoes gerente-seguranca gerente-usuarios gerente-credencial`

### AC-03: a marca é do administrador
Só ele vê e muda a marca, no cadastro do cliente, e a mudança só acontece depois de registrada na auditoria: se o registro falhar, a marca não muda. Para o gerente, a marca é recusada como um campo que não existe. Enquanto for especial, o cliente não recebe concessão nova.

**Prova:** `cd portal/api && npx jest cliente-especial`
**Prova:** `cd portal/web && npm test -- especial gerente`

## O que continua como na #206
- Trocar o endereço, a VPN ou o tipo de conexão exige digitar de novo as credenciais.
- O gerente exclui só o cliente que cadastrou, muda só as pessoas e as VPNs que criou, e não retira a concessão feita pelo administrador.

## Limites aceitos
- Número de WhatsApp e endereço curto são únicos: repetir o de um especial revela que está em uso, mas não por quem.
- Cliente novo nasce comum: para não aparecer ao gerente, o administrador marca já no cadastro.
- O nome que a própria pessoa digitou num token dela não é alterado.
- Quem já viu o cliente antes da marca continua sabendo que ele existia.
