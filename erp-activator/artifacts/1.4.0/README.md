# Ativador Java 1.4.0

[JAR](dm-mcp-module-activator-1.4.0.jar) · [SHA-256](dm-mcp-module-activator-1.4.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Esta versão adiciona a operação **`INVALIDATE`** à ação `ModuleActivationAction` como **primitiva de invalidação LOCAL confirmada por nó**. Combinada com o driver do MCP (`mge_modulo_invalidar_cluster`), é a **solução definitiva** para fazer um JAR novo valer em TODOS os nós do cluster. A versão do protocolo passa a **`1.2.0`** e a capacidade `INVALIDATE` entra na lista do `REGISTER`. Mantém intactos `ACTIVATE`, `RESET_EVENTS`, `REGISTER`, `INSPECT`, `BACKUP` e o relay `SAVE_RECORD`/`QUERY` da 1.3.0.

## O problema

Num cluster Sankhya, a propagação de invalidação de cache de módulo entre nós passa por um `Hazelcast ITopic` (`clearCache` → evento `jobInfo`). `ITopic` é **best-effort, sem garantia de entrega**: um nó momentaneamente fora do barramento perde a mensagem e **mantém a classe antiga em silêncio**. Por isso, subir o JAR (pela tela ou por SQL) muitas vezes só atualiza o nó atendente e o de jobs, deixando os demais com a versão velha — mesmo na 4.36. O `ACTIVATE` compensa isso com ACK+retry sobre um `IMap`, mas exige o processador registrado em cada nó (perdido a cada reinício).

## A solução definitiva: invalidação NÓ A NÓ

Em vez de depender de qualquer mensagem de cluster, invalida-se **cada nó por chamada direta ao IP dele**. `INVALIDATE` faz, no nó que atende a chamada, uma operação **puramente local e confirmada**:

1. Confere o SHA-256 do BLOB em `TSIJAR`.
2. `CustomModuleLoader.invalidateModule` (drop do cache local).
3. Recarrega via `getModule` (lê o BLOB compartilhado → JAR novo).
4. `Class.forName` + confere o SHA do code-source: a classe nova carregou daquele JAR.

Não usa broadcast, não precisa de processador registrado, não depende de ACK remoto. O MCP (`mge_modulo_invalidar_cluster`) percorre os IPs/hosts dos nós, chama `INVALIDATE` em cada um e agrega a confirmação — `completo=true` só quando todos confirmam. É idempotente.

## Parâmetros

`OPERACAO=INVALIDATE`, `CODMODULO`, `CODJAR`, `SHA256`, `CLASSES` (CSV). Opcional `BROADCAST=true` dispara, **adicionalmente**, o `clearCache` nativo (melhor-esforço, sem ACK) — desligado por padrão, por ser a parte não confiável. Nenhum parâmetro novo de botão: reaproveita os já cadastrados. Não grava JAR.

## Por que não um executor Hazelcast em todos os membros

Cada nó do ERP é um membro Hazelcast, mas as classes do ativador vivem no classloader do módulo, não no do membro; sem `UserCodeDeployment` (não habilitado no Sankhya), uma task enviada a `submitToAllMembers` falharia ao desserializar no membro. Por isso a via correta é a chamada HTTP direta por nó, de fora.

Os testes Java (`ActivationTests`) continuam passando; a operação não altera o protocolo de cluster do `ACTIVATE`.
