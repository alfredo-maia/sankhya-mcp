# Issue #191 — Tela da medição de dados pessoais

### AC-01: O administrador liga e desliga por empresa
Na aba Dados pessoais da empresa, em Integrações, a opção é salva com o cadastro. As outras opções de segurança e as outras empresas não mudam.
**Prova:** `node tests/portal-dados-pessoais.test.js`

### AC-02: Ligada, os números aparecem; desligada, para de contar
Com portal e gateway reais e ERP simulado, a consulta é contada só com a opção ligada. A mudança vale a partir da próxima conexão do agente, e a tela diz isso. O resumo traz só números. Quem é de outra empresa não vê, e quem não é administrador não liga.
**Prova:** `cd portal/api && npm run build && cd ../.. && node tests/e2e/tenant-isolation.e2e.js`

### AC-03: A tela compila e avisa o que limita os números
A tela mostra período, total, dado sensível em destaque, contagem parcial e período cortado. Conferida em computador e celular, no claro e no escuro.
Com o período cortado, a tela avisa e não afirma que nada foi medido.
**Prova:** `node tests/portal-dados-pessoais.test.js && cd portal/web && npm run build`

## Limites aceitos
- A tela não esconde nem bloqueia dados: isso é a próxima etapa da #187.
- Só administradores abrem Integrações. As demais pessoas seguem sem tela para estes números.
- O resumo soma no máximo as 999 chamadas mais recentes do período, e a tela avisa.
- A AC-03 prova os textos e a compilação; a aparência é conferida por imagem, à mão.
