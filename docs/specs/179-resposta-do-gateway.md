# SPEC: a resposta do Gateway chega inteira ou vira erro

No modo Gateway, o MCP junta as páginas do `loadRecords` numa resposta só. Hoje um campo com `$'`, `$&`, `` $` `` ou `$$` sai alterado (issue 179), e uma resposta cortada no meio de uma linha pode travar o servidor, que atende todos os clientes (issue 180). Cortada entre duas linhas, ela perde os dados sem aviso.

### AC-01: os dados saem como vieram do ERP
Campos com `$'`, `$&`, `` $` `` e `$$`, dentro ou fora de CDATA, chegam intactos, em uma página ou em várias, com um único `</entities>`.

**Prova:** `node tests/gateway-resposta.test.js sinais`

### AC-02: resposta cortada vira erro em menos de 1 segundo
Vale para o corte no meio de uma linha, dentro ou fora de CDATA, entre duas linhas, antes da primeira linha, no começo da resposta (até vazia) e em qualquer página. O erro diz que a resposta veio incompleta e pede para repetir a consulta. Nenhuma linha parcial é devolvida.

**Prova:** `node tests/gateway-resposta.test.js cortada`

### AC-03: a paginação continua igual
Tetos, ordem, número de chamadas, resposta sem linhas, erro do Sankhya e `</entity>` dentro de CDATA se comportam como antes.

**Prova:** `node tests/gateway-paging.test.js`

## Fora desta entrega
- Repetir a consulta automaticamente.
- Mudar a paginação ou os tetos.
- Issue 183.

## Limites aceitos
- Pedido que já traz `offsetPage` não passa por esta junção e segue sem mudança.
- Os testes usam respostas simuladas, sem ERP real.
