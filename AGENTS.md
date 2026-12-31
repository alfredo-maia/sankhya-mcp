# Regras do MCP Sankhya para agentes

Leia docs/entrega/REGRAS.md antes de começar. Aqui ficam só as regras deste projeto. Responda em português do Brasil, com frases curtas.

## Projeto
- Servidor MCP que deixa um agente de IA consultar o Sankhya e gravar nele com controle. Atende vários clientes, em produção.
- `index.js`, `http-server.js`, `core/`, `tools/`, `transports/`: servidor MCP, em Node puro. `portal/api`: NestJS. `portal/web`: React + Vite. `whatsapp/`: assistente só de leitura. `erp-activator/`: JAR instalado no ERP. `vpn-agent/`: conexão com as redes dos clientes.
- Arquitetura em `docs/architecture.md`, testes em `docs/testing.md`, estado da entrega em `docs/status.md`.

## Só com autorização explícita da pessoa responsável, para aquela ação
- **Merge no `main`: ele publica em produção sozinho**, pelo job `deploy` de `.github/workflows/ci-cd.yml`. Não há etapa intermediária.
- Qualquer gravação em ERP de cliente, inclusive homologação. Um ok anterior não vale para outra ação.
- Rodar `deploy/deploy.sh`, mexer nos contêineres `snkia-*`, na VPN ou no banco do portal. O `deploy.sh` descarta mudanças locais da pasta de produção.
- Trocar o binário em `erp-activator/artifacts/`.

## Regras do produto
- Segredo do portal nunca chega ao agente nem ao log. O portal só grava; não devolve o valor.
- Senha, token e chave guardados no ERP são escondidos do agente por padrão. Só o Master desliga, por empresa (`protegerSegredos`); no WhatsApp, nunca.
- A trava de permissões falha fechada: o que ela não consegue conferir é recusado, com a exceção já prevista para o SUP.
- Um cliente nunca enxerga dado, sessão ou permissão de outro. Mudança nessa área roda `node tests/e2e/tenant-isolation.e2e.js`.
- Escrita começa em simulação (`dryRun`) e só grava com confirmação. Com `gravadoNoBanco=true`, não repita a operação.
- Tabelas e campos de tela passam pelas ferramentas do Construtor, nunca por DDL.
- Toda leitura do ERP tem teto de linhas e de chamadas.

## Verificação
- MCP: `npm test`, com Node 24, Java 17 e Python 3. Usa ERP simulado.
- Portal: em `portal/api`, `npm test` e `npm run build`; em `portal/web`, `npm run build`.
- Diga sempre se o teste usou ERP simulado, simulação ou acesso real. Teste local não é aprovação funcional.
- Tela nova ou alterada: siga `DESIGN.md` e confira em computador e celular, claro e escuro.

## Arquivos grandes de hoje
`portal/web/src/pages/Clients.tsx`, `portal/web/src/ui.tsx`, `Connect.tsx`, `Integracoes.tsx`, `Users.tsx`, `Security.tsx`, `portal/web/src/api.ts` e `http-server.js` passam do limite de linhas. Não os aumente; dividir é uma entrega própria.
