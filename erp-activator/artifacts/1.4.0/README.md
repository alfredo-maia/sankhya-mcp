# Ativador Java 1.4.0

[JAR](dm-mcp-module-activator-1.4.0.jar) · [SHA-256](dm-mcp-module-activator-1.4.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Esta versão adiciona a operação **`INVALIDATE`** à ação `ModuleActivationAction`: invalida o cache do módulo Java em **todos os nós do cluster por broadcast nativo**, sem exigir `expectedNodes` e sem handshake por nó. A versão reportada do protocolo passa a **`1.2.0`** e a capacidade `INVALIDATE` entra na lista do `REGISTER`. Mantém intactos `ACTIVATE`, `RESET_EVENTS`, `REGISTER`, `INSPECT`, `BACKUP` e o relay `SAVE_RECORD`/`QUERY` da 1.3.0.

## Motivação

O upload de JAR por SQL (DMEXE, fluxo não gerenciado do MCP) grava o BLOB em `TSIJAR` mas **não** dispara o `ArquivoModuloListener`, então nenhum nó invalida o módulo em memória: cada nó continua com a classe antiga até reiniciar. O `ACTIVATE` resolve isso, mas exige a topologia completa (`expectedNodes`) e confirmação por nó — o que bloqueia quando os nós ainda não foram registrados um a um.

`INVALIDATE` cobre o caso intermediário: depois de gravar o JAR, dispara a invalidação de cache que o próprio ERP usa, alcançando todos os nós com uma chamada.

## Como funciona

1. **Nó atendente (confirmado):** confere o SHA-256 do BLOB, invalida, recarrega pelo `CustomModuleLoader` e valida que a classe nova carregou daquele JAR (reusa `activateNode`). Um nó de fato verificado.
2. **Broadcast nativo:** chama `ScheduledActionsUtils.clearCache(módulo)` → `ClusterSchedulerRuntime.clearCache` → evento `jobInfo`/`clearCache` publicado no cluster. No **4.36 (b145+)** o `JobsEventProcessor` executa `CustomModuleLoader.invalidateModule` **incondicionalmente em todo nó** que recebe o evento (a trava de nó-de-jobs é furada para `clearCache`). Cada nó recarrega o JAR do BLOB compartilhado no próximo uso.

> **Sensível à versão.** No fonte **4.14** o `JobsEventProcessor` retorna cedo em todo método quando o nó não roda jobs — lá o `clearCache` só invalidaria o nó de jobs. A invalidação cluster-wide depende do comportamento da 4.36 (confirmado no bytecode b145). Em nó único a operação apenas invalida localmente.

## Limite honesto

**Não há confirmação por nó.** Um nó desconectado do barramento no momento do evento mantém a classe antiga até o próximo `clearCache` ou reinício. Para garantia por nó (ACK), registre a topologia (`REGISTER` em cada nó) e use o fluxo gerenciado `ACTIVATE`. O retorno traz `broadcastSent` e `localVerified` para o chamador decidir.

## Parâmetros

`OPERACAO=INVALIDATE`, `CODMODULO`, `CODJAR`, `SHA256`, `CLASSES` (CSV). Nenhum parâmetro novo de botão: reaproveita os já cadastrados. Não grava JAR nem eventos.

Os testes Java (`ActivationTests`) continuam passando; a operação não altera o protocolo de cluster do `ACTIVATE` (canal `dmMcpModuleActivationV2`) — usa o canal nativo de jobs do ERP.
