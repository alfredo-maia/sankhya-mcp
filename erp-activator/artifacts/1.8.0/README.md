# Ativador Java 1.8.0

[JAR](dm-mcp-module-activator-1.8.0.jar) · [SHA-256](dm-mcp-module-activator-1.8.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Corrige o **deadlock de trava** do `INVALIDATE_CLUSTER`. Protocolo passa a **`1.5.1`**.

## Causa

A operação roda numa transação automática, que só faz commit ao final — **depois** do fan-out. Até a 1.7.0, o nó atendente pegava um `SELECT ... FOR UPDATE` na linha do módulo (consistência com o gravador DMEXE) e **segurava essa trava durante todo o fan-out**. Cada nó irmão, ao rodar o próprio `INVALIDATE`, tentava pegar a **mesma** trava e ficava esperando o nó atendente soltar — que só soltava no fim. Resultado observado no ERP da Social: nó atendente confirma, e os 6 irmãos estouram com `SocketTimeoutException: Read timed out` (≈30s cada, ~222s no total).

## Correção

O nó atendente faz a invalidação local **sem** segurar o `FOR UPDATE` durante o fan-out. A existência do módulo já é conferida dentro de `activateNode` (o `archive()` falha se o BLOB não existir). Cada nó irmão continua pegando a própria trava, brevemente, no seu `INVALIDATE` — em sequência, sem ninguém segurando por fora. O `INVALIDATE` simples (não-cluster) mantém a trava, pois não tem fan-out.

## Rollout

Suba este JAR no módulo 264 pela URL pública (propaga aos nós sem reiniciar). Confira `activatorVersion=1.5.1`. Os testes Java (`ActivationTests`) continuam passando.
