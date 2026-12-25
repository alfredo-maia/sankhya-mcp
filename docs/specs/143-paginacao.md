# Leitura completa no modo Gateway

O Gateway devolve no máximo 50 linhas por página. O MCP junta as páginas e entrega uma resposta só.

### AC-01: as páginas chegam juntas
Uma consulta com mais de 50 linhas devolve todas, em um XML como o do modo antigo, até o teto da consulta.

**Prova:** `node tests/gateway-paging.test.js`

### AC-02: toda leitura termina
A leitura para sozinha mesmo quando o Gateway responde errado: página vazia dizendo que há mais, ou a mesma página repetida. O número de chamadas tem limite.

**Prova:** `node tests/gateway-paging.test.js`
