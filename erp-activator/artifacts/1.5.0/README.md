# Ativador Java 1.5.0

[JAR](dm-mcp-module-activator-1.5.0.jar) · [SHA-256](dm-mcp-module-activator-1.5.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Adiciona a operação **`INVALIDATE_CLUSTER`**: invalidação de cache de módulo em todo o cluster **sem depender de VPN**, por **fan-out interno** a partir do nó atendente. Protocolo passa a **`1.3.0`**; capacidade `INVALIDATE_CLUSTER` entra no `REGISTER`. Mantém `INVALIDATE` (1.4.0), `ACTIVATE`, `RESET_EVENTS`, `REGISTER`, `INSPECT`, `BACKUP` e o relay da 1.3.0.

## O que resolve

A invalidação nó-a-nó da 1.4.0 (`mge_modulo_invalidar_cluster`) é confiável, mas exige que o **servidor MCP alcance os IPs internos** dos nós — ou seja, VPN. Num ambiente com VPN instável, isso é frágil. `INVALIDATE_CLUSTER` tira a VPN do caminho: o chamador externo fala **só com a URL pública**; o fan-out acontece **dentro da LAN do cluster**.

## Como funciona

O nó que atende a chamada (via balanceador) está na LAN junto dos outros. Ao receber `INVALIDATE_CLUSTER`, ele:

1. Faz o `INVALIDATE` **local** (confere SHA, invalida, recarrega do BLOB, verifica a classe).
2. Lê os nós do cluster (`PROP_AVAILABLE_NODES`) e, para **cada outro nó**, faz **login + `INVALIDATE` por HTTP interno** (`http://<ip>:<porta>`), coletando `verified` de cada um.
3. Devolve `perNode`, `confirmados`, `total` e `completo` (só `true` com todos). Idempotente.

## Credencial de serviço (obrigatória, via -D)

O login interno usa uma **conta de serviço** fornecida por propriedades de JVM na subida de cada nó:

```
-Ddm.mcp.nodeauth.user=<usuario>
-Ddm.mcp.nodeauth.pass=<senha>
-Ddm.mcp.nodeauth.port=8180   # opcional, default 8180
```

Recomenda-se um **usuário de mínimo privilégio**, autorizado só ao botão do ativador — se vazar, só permite invalidar cache. O código **nunca lê nem desofusca** senha do armazenamento do ERP: a credencial é sempre a que você configurou no `-D`. A senha só trafega no login interno e **não é logada**.

## Parâmetros

`OPERACAO=INVALIDATE_CLUSTER`, `CODMODULO`, `CODJAR`, `SHA256`, `CLASSES` (CSV), `ACTION_ID` e `MASTER_ENTITY` (o botão a replicar nos outros nós — o MCP envia automaticamente). Não grava JAR.

## Rollout

Instale o JAR 1.5.0 no módulo do ativador e propague aos nós (uma vez, pela via já existente). A partir daí, `mge_modulo_invalidar_cluster_interno` cobre o cluster pela URL pública, sem VPN. Os testes Java (`ActivationTests`) continuam passando.
