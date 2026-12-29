# SPEC: telas do gerente

**Situação:** issue #206, aprovada em 29/12/2026. Ainda não entregue. As regras gerais estão em `206-perfil-gerente.md`.

### AC-01: telas
O menu do gerente traz Clientes, Integrações, Usuários, VPN, Ativador e Segurança, só com o que é dele e sem botão que o servidor recusaria. O administrador vê quem cadastrou cada cliente. Administrador, operador e leitor continuam como hoje.

**Prova:** `cd portal/web && npm test -- gerente`

O portal web ainda não tem testes: esta entrega cria o comando `npm test` dele e o inclui no CI.
