# Issue #202 — Valores da folha por funcionário e ajuste dos nomes

### AC-01: Valor da folha por funcionário não chega à IA
Com a máscara ligada, `VLREVENTO`, `VLRMOV` e os demais valores da folha saem `[protegido]` ou a consulta é recusada, inclusive com apelido, expressão, subconsulta, filtro por funcionário serviço genérico em XML ou resumo do relatório.
**Prova:** `node tests/lgpd-folha.test.js`

### AC-02: Total por grupo de 5 pessoas ou mais aparece
`SUM` com `HAVING COUNT(DISTINCT CODFUNC) >= 5` funciona. Sem essa condição, com número menor, contando outra tabela ou com um jeito de contorná-la, não. Contagem de pessoas aparece.
**Prova:** `node tests/lgpd-folha.test.js`

### AC-03: Nomes reais são reconhecidos, e os do dia a dia continuam aparecendo
Documentos, saúde e vida sexual do dicionário são reconhecidos. `SALANT` e `VALOR` fora da folha, venda por vendedor com o nome do funcionário, percentuais do imposto PIS e síndico do edifício aparecem. O número PIS com casa decimal é escondido.
**Prova:** `node tests/lgpd-folha.test.js && node tests/lgpd-protecao.test.js`

### AC-04: O que já funcionava continua
WhatsApp, relatório, medição e gateway seguem passando.
**Prova:** `node tests/lgpd-channel.test.js && node tests/relatorio.test.js && node tests/lgpd-medir.test.js && node tests/lgpd-protecao-gateway.test.js && node tests/lgpd-medir-gateway.test.js`

## Limites aceitos
- Diferença entre dois totais pode revelar o valor de uma pessoa.
- `mge_crud_resumir` e o resumo do relatório escondem a soma da folha, porque não conferem o tamanho do grupo.
- Na folha, valores que não são de uma pessoa, como os da tabela de faixas, também são escondidos.
- Visão ou campo `AD_` com nome fora do padrão precisa ser conferido em cada cliente.
- Senhas guardadas em campos do ERP não entram nesta entrega.
