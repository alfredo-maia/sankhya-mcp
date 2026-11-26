# Ativador Java 1.6.0

[JAR](dm-mcp-module-activator-1.6.0.jar) · [SHA-256](dm-mcp-module-activator-1.6.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Ajusta o `INVALIDATE_CLUSTER` (invalidação em cluster sem VPN, da 1.5.0) para **receber a credencial de serviço por parâmetro**, enviada pelo MCP — que já a tem no cofre. Com isso, a via sem-VPN roda **sem `-D` e sem reiniciar os nós**. Protocolo passa a **`1.4.0`**. Nada mais muda em relação à 1.5.0.

## Por quê

Na 1.5.0 a credencial do fan-out vinha só de `-Ddm.mcp.nodeauth.*` — o que exigia editar a inicialização de cada nó e reiniciar (intervenção pesada em produção). O MCP **já** possui a credencial do ERP (cifrada no cofre, decifrada só do lado servidor). Então o caminho certo é o MCP **passar** essa credencial na chamada; o ativador usa e descarta, sem guardar nada.

## Como funciona

`INVALIDATE_CLUSTER` lê a credencial nesta ordem:

1. **Parâmetros `NODEAUTH_USER` / `NODEAUTH_PASS`** (e `NODEAUTH_PORT`, opcional) — o MCP os envia automaticamente.
2. **Fallback `-Ddm.mcp.nodeauth.user/pass/port`** — para quem preferir configurar nos nós.

Se faltarem os dois, a operação recusa com mensagem clara (sem efeito).

## Segurança

- O ativador **nunca lê nem desofusca** senha do armazenamento do ERP; só usa a credencial recebida (ou a de `-D`).
- A senha não é trimada nem logada. Vem no corpo da chamada `ActionButtonsSP.executeJava`, que **não loga parâmetros** (conferido na fonte) — e é a mesma credencial que o MCP já envia no corpo de todo `MobileLoginSP.login`, então não há exposição nova.
- A senha trafega e fica em memória apenas durante o fan-out; nada é persistido fora do cofre do MCP.

## Rollout

Re-suba este JAR no módulo do ativador pela URL pública (como o 1.5.0, propaga aos nós sem reiniciar). A partir daí, `mge_modulo_invalidar_cluster_interno` e o upload gerenciado com `clusterInvalidation: "internal"` rodam sem VPN e sem `-D`. Os testes Java (`ActivationTests`) continuam passando.
