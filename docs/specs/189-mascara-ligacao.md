# Issue #189 — Máscara do WhatsApp em campo de ligação

### AC-01: Dado pessoal de ligação ou com período sai mascarado
No resumo do WhatsApp, `Parceiro.TELEFONE`, `Parceiro.CEP` e `DTNASC:ano` saem como `[protegido]`, como o campo simples. Contagem, soma de valor comum, nome e cidade continuam visíveis.
**Prova:** `node tests/lgpd-channel.test.js`

### AC-02: O relatório recusa o mesmo campo por ligação
Agrupar, somar ou dividir um relatório por dado pessoal continua recusado, também por ligação. O relatório já fazia isso; a prova protege contra regressão.
**Prova:** `node tests/relatorio.test.js`

### AC-03: O canal e o MCP comum seguem iguais no resto
O isolamento entre empresas e as travas do WhatsApp continuam valendo, e o MCP comum segue sem máscara.
**Prova:** `cd portal/api && npm run build && cd ../.. && node tests/e2e/tenant-isolation.e2e.js`

## Limites aceitos
- Nome e razão social continuam visíveis no WhatsApp.
