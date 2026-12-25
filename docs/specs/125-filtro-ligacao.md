# Filtro por ligação sem brecha na trava

O critério da consulta aceita campo de ligação, como `Parceiro.TIPPESSOA`, e o MCP o traduz para subconsulta.

### AC-01: a ligação simples vira subconsulta
Um predicado simples sobre a ligação é traduzido pela chave dela. O que não for simples é recusado sem rodar a consulta de registros (`loadRecords`); ler o dicionário antes disso é esperado.

**Prova:** `node tests/crud-ligacao-subconsulta.test.js`

### AC-02: subconsulta não dá acesso a tabela proibida
Quem não tem acesso a uma tabela é recusado ao citá-la em subconsulta do critério, qualquer que seja o resto do texto, inclusive com literais e comentários. O que a trava não consegue conferir é recusado.

**Prova:** `node tests/perm-guard.test.js`
