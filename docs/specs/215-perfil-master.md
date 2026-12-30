# SPEC: perfis Master e Administrador, com Cliente Especial só do Master

**Situação:** issue #215. Pedido do responsável em 30/12/2026. Substitui, na #206 e na #213, o que limitava o gerente ao que ele cadastrou.

Os nomes mudam na tela; no banco e no código o valor gravado continua o mesmo: `admin` é **Master** e `gerente` é **Administrador**.

| | Master | Administrador | Operador e leitor |
|---|---|---|---|
| Cliente comum e a VPN dele | tudo | tudo; VPN que ele muda só conecta depois de aprovada | conforme a concessão |
| Cliente Especial e a VPN dele | tudo | não existe | não existe |
| Pessoas | todas | todas, menos os Masters, que não existem para ele | não |
| Dar o perfil Master, marcar Cliente Especial, aprovar VPN, desconectar todas as VPNs, ver o log de chamadas da API | sim | não | não |

### AC-01: Cliente Especial
É um checkbox no cadastro do cliente, que só o Master vê e muda. Marcado, o cliente e tudo o que é dele somem para todos os outros: portal, VPN, concessões, tokens, testes, consultas, auditoria, MCP e WhatsApp. O código dele responde igual a um inventado. O nome de um token também não o cita: preso a ele ou com o nome dele, aparece um nome genérico, sem o código do cliente, na lista, na auditoria e na confirmação de acesso. A VPN usada só por Cliente Especial some até para o Administrador que a cadastrou. A VPN que um Master cadastrou e ainda não ligou a nenhum cliente também não aparece, porque pode ser de um especial que ele vai cadastrar em seguida. Vale o perfil de quem cadastrou na hora, mesmo que mude depois.

**Prova:** `cd portal/api && npx jest cliente-especial especial-varredura gerente-clientes gerente-rotas gerente-rede-auditoria gerente-vpn gerente-seguranca`
**Prova:** `cd portal/api && npm run build && cd ../.. && node tests/e2e/tenant-isolation.e2e.js`
**Prova:** `cd portal/web && npm test -- especial`

### AC-02: o Administrador trabalha como o Master no resto
Cadastra, edita e exclui qualquer cliente e VPN que não sejam de Cliente Especial. Cadastra, exclui e desativa pessoas, troca senha, segundo fator, telefone e perfil, e dá e retira acessos, inclusive os que o Master deu. Vê a auditoria e as consultas de toda a equipe, e salva relatório para a empresa toda. Assumir a conta de quem tinha acesso a um Cliente Especial não dá acesso a ele.

**Prova:** `cd portal/api && npx jest gerente-clientes gerente-concessoes gerente-usuarios gerente-rede-auditoria gerente-vpn trocar-perfil`

### AC-03: o Master não existe para o Administrador
Não aparece na lista de pessoas, nos superiores, nos acessos, nas consultas nem na auditoria, nem como autor: no próprio perfil e na resposta do login a pessoa não recebe quem a cadastrou, e o relatório salvo por um Master aparece como de usuário removido. Qualquer mudança na conta de um Master responde como pessoa inexistente e não muda nada. Pedir o perfil Master responde como um perfil inventado, e a mensagem não lista os perfis. As telas dele não citam Master nem Cliente Especial.

**Prova:** `cd portal/api && npx jest gerente-usuarios gerente-concessoes gerente-rotas trocar-perfil`
**Prova:** `cd portal/web && npm test -- gerente perfil`

## O que continua
- Trocar endereço, VPN ou tipo de conexão de um cliente exige digitar de novo as credenciais (Administrador).
- Se um Cliente Especial usa a mesma VPN de um cliente comum, o Administrador vê e testa essa VPN, mas não a muda, não exclui nem desconecta, e não recebe as observações dela. Em qualquer VPN, a observação que cita Cliente Especial ou Master também não aparece.
- Ninguém troca o próprio perfil, e sempre sobra um Master.

## Limites aceitos
- Texto que o Master digita no cadastro de algo comum (nome e endereço de VPN dividida, nome de pessoa, dados de cliente comum) aparece como foi digitado. O que é dividido com um Cliente Especial deve ter nome neutro.
- Nome de usuário, número de WhatsApp e endereço curto são únicos: repetir um que é de Master ou de Cliente Especial revela que está em uso, mas não por quem.
- Quem viu um cliente antes de ele ser marcado continua sabendo que ele existia. Por isso o Master marca já no cadastro.
- O valor gravado dos perfis e os textos das telas do Master estão no código da página, que é o mesmo para todos.
