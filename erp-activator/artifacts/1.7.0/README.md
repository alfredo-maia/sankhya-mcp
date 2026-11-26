# Ativador Java 1.7.0

[JAR](dm-mcp-module-activator-1.7.0.jar) · [SHA-256](dm-mcp-module-activator-1.7.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Corrige os dois bloqueios encontrados ao testar o `INVALIDATE_CLUSTER` (fan-out interno, sem VPN) na Social e adiciona diagnóstico por passo. Protocolo passa a **`1.5.0`**.

## 1. Causa do "Elemento de um EntityPrimaryKey não pode ser nulo"

O `ServerSideAction` do Sankhya trata todo parâmetro de botão cujo nome começa com **`MASTER_`** como campo do **registro mestre** da entidade do botão. Ele monta esse registro e o carrega pela PK **antes** de chamar a ação. A 1.6.0 recebia `MASTER_ENTITY`, então o Sankhya tentava carregar uma DMEXE sem `CODEXE` e falhava antes de qualquer lógica do ativador.

Prova no ERP da Social (26/11/2026): `INVALIDATE` normal funciona; o mesmo `INVALIDATE` com um parâmetro extra `MASTER_X` reproduz o erro; com `BTN_ENTITY` funciona.

Correção:
- O parâmetro passa a se chamar **`BTN_ENTITY`**.
- **`ACTION_ID`** e **`BTN_ENTITY`** viram **opcionais**: quando ausentes, o ativador usa o ID e a instância do próprio botão chamado.
- Um teste de regressão (`tests/activator-param-names.test.js`) impede que um parâmetro `MASTER_*` volte a aparecer.

## 2. "Usuario sem permissao para o botao do ativador" ao rodar pela tela

O `executeJava` nativo trata `masterEntityName` como **opcional**, e algumas telas (por exemplo, telas adicionais como "DBExplorer ++") não o enviam. A `ButtonAuthorization` exigia esse atributo e recusava a chamada até para o SUP.

Correção: `masterEntityName` ausente é aceito. Quando vier, precisa bater com a instância do botão. O vínculo continua garantido pelo **cadastro no banco**: a classe precisa ser `ModuleActivationAction` e o `entityName` do XML precisa ser igual à instância do botão.

## 3. Diagnóstico do `INVALIDATE_CLUSTER`

A operação não estoura mais na primeira falha. Ela devolve:
- `steps`: passos concluídos (botão, credencial, invalidação local, topologia).
- `perNode` e `errors`: resultado de cada nó. Em caso de recusa, vem o **motivo devolvido pelo próprio nó** (login recusado, `INVALIDATE` recusado com a mensagem, versão antiga do ativador etc.).
- `failedStep`, `error` e `trace`: o passo exato, a exceção e as primeiras linhas do stack, quando algo falha antes do fan-out.

`completo=true` só quando todos os passos concluem e todos os nós confirmam.

## XML do botão (opcional, para uso pela tela)

O botão 1109 da Social está com `<params></params>` vazio. As chamadas via API funcionam assim, porque o ERP repassa os parâmetros enviados. Para rodar o botão **pela tela**, declare os parâmetros abaixo. Os parâmetros internos (`NODEAUTH_*`, `ACTION_ID`, `BTN_ENTITY`) **não** devem ser declarados: o MCP os envia, e a tela não deve pedir senha.

```xml
<actionConfig>
  <javaCall codModulo="264" className="br.com.dm.sankhya.mcp.ModuleActivationAction"
            entityName="DMEXE" refreshType="NONE" txManual="false"/>
  <params>
    <promptParam name="OPERACAO" label="Operação" paramType="S" required="true"/>
    <promptParam name="CODMODULO" label="Módulo alvo" paramType="I" required="false"/>
    <promptParam name="CODJAR" label="JAR alvo" paramType="I" required="false"/>
    <promptParam name="SHA256" label="SHA-256 esperado" paramType="S" required="false"/>
    <promptParam name="CLASSES" label="Classes esperadas (CSV)" paramType="S" required="false"/>
    <promptParam name="ENTITIES" label="Entidades para RESET_EVENTS (CSV)" paramType="S" required="false"/>
    <promptParam name="EXPECTED_NODES" label="Nós esperados (CSV)" paramType="S" required="false"/>
    <promptParam name="BROADCAST" label="Broadcast clearCache (true/false)" paramType="S" required="false"/>
  </params>
</actionConfig>
```

Depois de alterar o XML, rode uma operação pelo MCP (por exemplo, o REGISTER) para confirmar que o caminho da API continua respondendo.

## Rollout

Suba este JAR no módulo 264 pela URL pública (como as versões anteriores, ele propaga aos nós sem reiniciar). Confira `activatorVersion=1.5.0` e `INVALIDATE_CLUSTER` nas capacidades. Os testes Java (`ActivationTests`) continuam passando.
