# SPEC: negação sobre campo de ligação é recusada em qualquer forma

O filtro do `mge_crud_resumir` e do `mge_crud_load_records` traduz `Parceiro.EMAIL LIKE '...'` para uma subconsulta. Com `NOT` na frente, a tradução inclui registros sem parceiro, e a soma sai errada sem aviso. Hoje só `NOT Parceiro.EMAIL ...` é recusado; com parênteses ou comentário no meio, passa. Com dados fictícios, a soma dá 500, e o certo é 200.

### AC-01: negação com parênteses sobre ligação é recusada
Vale para `NOT (...)`, `NOT(...)`, parênteses aninhados e grupo com outros filtros, como `NOT (this.CODEMP = 1 AND Parceiro.EMAIL LIKE ?)`. A mensagem é a de hoje, com a subconsulta pronta para a pessoa completar.

**Prova:** `node tests/crud-ligacao-negacao.test.js recusa`

### AC-02: comentário não esconde a negação
`NOT /* x */ (...)` e `NOT -- AND` seguido de quebra de linha também são recusados.

**Prova:** `node tests/crud-ligacao-negacao.test.js comentario`

### AC-03: filtro sem negação sobre a ligação continua igual
Continuam traduzidos, com o mesmo resultado: `NOT IN`, `NOT LIKE` e `IS NOT NULL` do próprio campo; parênteses comuns; `NOT (...)` só com campos da tabela principal ao lado de um filtro de ligação; e a palavra `NOT` dentro de um texto entre aspas.

**Prova:** `node tests/crud-ligacao-negacao.test.js continua && node tests/crud-ligacao-subconsulta.test.js`

### AC-04: o filtro recusado não chega ao Sankhya
As duas ferramentas respondem com a recusa antes de chamar o `loadRecords`.

**Prova:** `node tests/crud-ligacao-negacao.test.js ferramentas`

## Fora desta entrega
- Traduzir negações.
- Issues 179, 180 e 183.

## Limites aceitos
- `<>`, `NOT IN`, `NOT LIKE` e `IS NULL` sobre ligação deixam de fora o registro sem a ligação. Já é assim, e a descrição da ferramenta avisa.
- Quem usa hoje `NOT (Ligacao.CAMPO ...)` passa a receber a recusa com a orientação, no lugar de um número errado.
