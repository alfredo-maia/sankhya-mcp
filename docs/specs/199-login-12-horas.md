# SPEC: login do MCP dura 12 horas por padrão

**Situação:** issue #199, aprovada em 27/12/2026.

O login do agente terminava 8 horas depois da entrada, mesmo em uso, e quem trabalha o dia inteiro entrava mais de uma vez. O padrão vale em dois lugares: no login para várias empresas e na conferência de cada empresa sem prazo próprio. Os dois passam a 12 horas.

### AC-01: 12 horas para quem não tem prazo próprio
Vale para o login de várias empresas e para o de uma empresa só. Até 12 horas, o acesso funciona e a empresa aparece na lista. Depois, é recusado e pede login. Renovar não estende o prazo.

**Prova:** `cd portal/api && npm test -- login-prazo oauth.service.spec security.spec`

### AC-02: o prazo escolhido pela empresa continua valendo
Empresa com 2 ou 8 horas recusa no próprio prazo, também no login para várias empresas.

**Prova:** `cd portal/api && npm test -- login-prazo`

### AC-03: login já aberto não ganha tempo
Quem entrou antes da mudança termina no prazo com que o login nasceu.

**Prova:** `cd portal/api && npm test -- login-prazo`

### AC-04: o painel mostra o padrão que o portal aplica
**Prova:** `node tests/portal-login-prazo.test.js && cd portal/web && npm run build`

## Limites aceitos
- Uma máquina deixada aberta dá acesso por até 4 horas a mais. A empresa que precisar de menos configura o próprio prazo.
- O máximo continua 24 horas. Token fixo e WhatsApp não mudam.
