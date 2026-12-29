# SPEC: telas do gerente

**Situação:** issue #206, aprovada em 29/12/2026. Entrega das telas; o cadastro de VPN pelo gerente vem na seguinte. As regras gerais estão em `206-perfil-gerente.md`.

### AC-01: telas
O menu do gerente traz Clientes, Integrações, Usuários, VPN, Ativador e Segurança, só com o que é dele e sem botão que o servidor recusaria. O administrador vê quem cadastrou cada cliente. Administrador, operador e leitor continuam como hoje.

**Prova:** `cd portal/web && npm test -- gerente`

### AC-02: trocar o perfil de um usuário
O administrador troca o perfil de outra pessoa entre administrador, gerente, operador e leitor, na tela de Usuários, com confirmação quando entra ou sai um administrador. Vale na hora, sem novo login, e fica na auditoria: a troca e o registro dela são gravados juntos, e uma queda no meio não deixa a troca sem registro. Se o perfil mudou depois que a tela abriu, o portal recusa e a tela mostra o atual. Quem deixa de ser administrador fica só com os clientes concedidos a ele. Ninguém troca o próprio perfil, e o portal nunca fica sem administrador. Gerente, operador e leitor não trocam perfil.

**Prova:** `cd portal/api && npx jest trocar-perfil && cd ../web && npm test -- perfil`

### AC-03: depois do aviso de conflito
Quando o portal avisa que o cliente mudou, a tela busca os dados de novo: reabrir o formulário mostra a versão atual.

**Prova:** `cd portal/web && npm test -- conflito`

Esta entrega cria o comando `npm test` do portal web e o inclui no CI.
