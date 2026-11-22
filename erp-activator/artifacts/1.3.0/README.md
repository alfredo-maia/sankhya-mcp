# Ativador Java 1.3.0

[JAR](dm-mcp-module-activator-1.3.0.jar) · [SHA-256](dm-mcp-module-activator-1.3.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Esta versão adiciona a operação **`SAVE_RECORD`** à ação interna `McpRelayAction`, para gravar entidades de dicionário por dentro do ERP, via `ServiceCaller` (sessão interna, `mobileLogin=false`). Mantém intactos o ativador de módulos, a autorização nativa do botão, o protocolo de cluster e a operação `QUERY` da 1.2.0.

## Motivação

Desde a 4.36, `ValidadorAcessosCrud.checkSaveAcess` recusa gravar 4 entidades de dicionário (`Campo`, `BotaoAcao`, `EventoProgramavel`, `ArquivoModulo`) quando a sessão é *mobile* e a flag `snk.block.create.btn.action.api` (default **true**) está ligada. O MCP sempre autentica por `MobileLoginSP.login` (`mobileLogin=true`), então o `CRUDServiceProvider.saveRecord` externo bate na trava.

O único contexto não-mobile da 4.36 é o `ServiceCaller`: `callService` faz `AuthenticationInfo.setMobileLogin(false)` e despacha o serviço aninhado por `HttpServiceBroker.directCall`, salvando/restaurando o `ServiceContext`. `SAVE_RECORD` reproduz exatamente isso: grava por dentro, passando limpo pela validação, sem desligar o controle do Sankhya.

## Operações

- `OPERACAO=QUERY` — `SELECT`/`WITH` somente leitura (inalterado desde 1.2.0).
- `OPERACAO=SAVE_RECORD` — grava uma entidade de dicionário via `ServiceCaller.callAsXml("CRUDServiceProvider.saveRecord", "mge", DATASET, cb)`.
  - Params: `ENTITY` (rootEntity), `DATASET` (o `<dataSet>` já montado), `SERVICE` (opcional; só `CRUDServiceProvider.saveRecord`).
  - Guard-rails: `ENTITY` ∈ `{Campo, BotaoAcao, EventoProgramavel}`; o `rootEntity` do `DATASET` tem de bater com `ENTITY`; teto de 200 000 caracteres.
  - Retorno `DM_MCP_RELAY_V1:{...}` com `saved=true` + `responseBody`, ou `saved=false` + `serviceStatus`/`serviceMessage` quando o próprio serviço recusa (a mensagem real é devolvida ao MCP, sem repetição).
  - `ArquivoModulo` (upload de JAR) **não** entra aqui: é upload de arquivo, não saveRecord inline; fica para uma operação própria.

## Autorização

Reusa `ButtonAuthorization.require(ctx, McpRelayAction.class.getName())`: identidade autenticada do ERP e permissão do botão nativo continuam obrigatórias. O facade interno vem de `ServiceContext.getCurrent().getRequestSessionAttribute("MGEFrontFacade")`.

Os testes Java (`ActivationTests`) continuam passando; o relay não altera o protocolo de cluster.
