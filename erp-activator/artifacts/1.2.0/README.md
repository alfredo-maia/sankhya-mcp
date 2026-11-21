# Ativador Java 1.2.0

[JAR](dm-mcp-module-activator-1.2.0.jar) · [SHA-256](dm-mcp-module-activator-1.2.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Esta versão adiciona a ação interna **`McpRelayAction`** (`br.com.dm.sankhya.mcp.McpRelayAction`), um relay executado dentro do ERP para o MCP. Mantém intactos o ativador de módulos, a autorização nativa do botão e o protocolo de cluster da 1.1.1.

## Motivação

Quando o opcional de Gateway está habilitado na licença, toda chamada externa autenticada por `MobileLoginSP.login` (`mobileLogin=true`) exige um Bearer Token do Autenticador — atingindo as operações legadas do MCP (ex.: `DbExplorerSP.executeQuery`). O relay roda **in-process**, sob a sessão autenticada do usuário, então suas operações internas não passam pela verificação de token por-operação. Apenas o disparo único (`ActionButtonsSP.executeJava`) cruza a trava uma vez.

## Operações

- `OPERACAO=QUERY` — executa um `SELECT`/`WITH` (somente leitura, statement único, teto de 5000 linhas) via `JdbcWrapper`/`JapeSession` e retorna `DM_MCP_RELAY_V1:{...}` com `columns`, `rows`, `rowCount` e `truncated`.

Escritas (CRUD/eventos) não são expostas como SQL arbitrário; serão adicionadas como operações próprias, reaproveitando os guard-rails do lado Node.

## Autorização

Reusa `ButtonAuthorization`, agora parametrizado pela classe esperada do botão (`require(ctx, expectedClassName)`), preservando o comportamento do `ModuleActivationAction`. A identidade autenticada do ERP e a permissão do botão nativo continuam obrigatórias.

Os testes Java (`ActivationTests`) do ativador continuam passando; o relay não altera o protocolo de cluster.
