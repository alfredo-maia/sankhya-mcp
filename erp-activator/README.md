# Ativador de módulos Java do MCP Sankhya

[Início](../README.md) · [Configuração](../docs/configuration.md) · [Operação e recuperação](../docs/operations.md)

## Download

O [JAR compilado 1.0.0](artifacts/1.0.0/dm-mcp-module-activator-1.0.0.jar),
o [checksum SHA-256](artifacts/1.0.0/dm-mcp-module-activator-1.0.0.jar.sha256)
e os [metadados do build](artifacts/1.0.0/build-info.json) estão versionados no repositório.
No GitHub, abra o JAR e use **Download raw file**. Confira o checksum antes de instalar;
as instruções abaixo também se aplicam ao binário publicado.

Componente Java dedicado, chamado pelo serviço nativo `ActionButtonsSP.executeJava`.
Não altera o JAR de negócio nem expõe HTTP sem autenticação. O botão deve ter
`CONTROLAACESSO=S` e acesso restrito aos operadores autorizados de implantação.
Instale em módulo estável separado. O fluxo gerenciado recusa atualizar esse módulo.

Estado registrado nesta entrega: fonte, build e testes locais preparados; instalação
e validação nos ERPs pendentes. Veja o [registro datado da entrega](../docs/status.md).
APIs verificadas no fonte local 4.14 e compiladas contra os JARs locais 4.35b448.
`REGISTER` testa a compatibilidade do classloader na versão instalada. Isso não
substitui validação funcional na Social/RM. Não usar credenciais com bloqueio pendente.

## Build

Requer JDK com `javac`, `java` e `jar`, Python 3 e bibliotecas locais licenciadas do ERP:

```sh
python3 erp-activator/build.py --libs /caminho/para/libs-do-erp
```

Gera `dist/dm-mcp-module-activator-1.0.0.jar`, SHA-256 e `build-info.json`.
O pacote contém somente nossas classes; não redistribui os JARs do ERP.
O mesmo JAR contém `ArchiveChecks`, utilizado no servidor MCP para validar
estrutura ZIP, CRC, limite expandido e impedir autoatualização antes da gravação.
O teste de bytecode/linkage ocorre depois na JVM real do ERP.

## Instalação inicial — Social, depois RM

1. Confirmar versão do ERP, acesso administrativo funcional e janela de validação.
   Não instalar por tentativa de login com senha de fallback. Registrar os endereços
   diretos de TODOS os nós da Social e qual é o nó de jobs.
   Configurar em cada JVM `-Ddm.mcp.moduleActivation.allowedUsers=CODUSU1,CODUSU2`
   com os códigos reais dos operadores autorizados. A lista não vem dos parâmetros
   da chamada e não tem fallback permissivo. O componente exige sessão autenticada
   e usuário autorizado também para backup/inspeção; os pares do cluster validam
   o mesmo usuário antes de processar o evento. Manter o controle de acesso nativo
   do botão, além dessa configuração.
2. Pela tela administrativa do ERP, criar um módulo separado e instalar o JAR do
   ativador. Não depende do fluxo de upload que este componente precisa reparar.
3. Criar um botão Java restrito aos administradores, associado a `ModuloAdicional`,
   apontando para `br.com.dm.sankhya.mcp.ModuleActivationAction`. Usar transação
   automática (`txManual=false`), sem linhas de negócio necessárias. Configuração:

```xml
<actionConfig>
  <javaCall codModulo="CODMODULO_DO_ATIVADOR"
            className="br.com.dm.sankhya.mcp.ModuleActivationAction"
            entityName="ModuloAdicional" refreshType="NONE" txManual="false"/>
  <params>
    <promptParam name="OPERACAO" label="Operação" paramType="S" required="true"/>
    <promptParam name="CODMODULO" label="Módulo alvo" paramType="I" required="false"/>
    <promptParam name="CODJAR" label="JAR alvo" paramType="I" required="false"/>
    <promptParam name="SHA256" label="SHA-256 esperado" paramType="S" required="false"/>
    <promptParam name="CLASSES" label="Classes esperadas (CSV)" paramType="S" required="false"/>
    <promptParam name="ENTITIES" label="Entidades para RESET_EVENTS (CSV)" paramType="S" required="false"/>
    <promptParam name="EXPECTED_NODES" label="Nós esperados (CSV)" paramType="S" required="false"/>
  </params>
</actionConfig>
```

4. **Social:** acessar diretamente cada nó e executar o botão com `OPERACAO=REGISTER`.
   Registrar `node`, `nodes`, `cluster` e a versão Java devolvidos. Um único acesso
   pelo balanceador não garante registro nos demais nós. O registro é em memória:
   deve ser refeito em cada nó após reinício do ERP. Nó novo/reiniciado sem registro
   não confirma ativação; a operação retorna pendente, nunca sucesso global.
   Esta entrega não inclui um hook automático de inicialização do servidor.
   Upgrade do próprio ativador exige procedimento controlado e reinício/novo
   registro dos nós, para remover processadores da versão anterior da memória.
5. **RM:** executar `REGISTER` no nó único. A resposta deve indicar `cluster=false`.
6. Copiar `module-activation.config.example.json` para
   `module-activation.config.json` (ignorado pelo Git), preencher IDs reais, URL
   EXATA do ambiente, identidades dos nós e habilitar o cliente validado.
   `SANKHYA_MODULE_ACTIVATION_CONFIG` permite usar outro arquivo. Ambientes com URLs
   diferentes exigem configuração correspondente; o código recusa cruzar URLs.
7. Testar primeiro um módulo controlado, com classe conhecida, backup e rollback
   validado. Só depois habilitar os demais módulos. Registrar evidências por nó.

Antes de habilitar, confira o [limite de seleção dos perfis AGENT_ENV](../docs/configuration.md#limite-atual-dos-perfis-agent_env).
O exemplo SOCIAL/RM não é selecionado automaticamente por um acesso `?profile=`.
Os atalhos locais de upload também não encaminham `classesEsperadas`; consulte o
[guia de JARs](../docs/jars.md) para escolher um cliente compatível com o fluxo gerenciado.

## Operações do componente

- `REGISTER`: testa APIs privadas necessárias e registra o processador de cluster
  neste nó. Informa identidade/topologia. Não grava TSIJAR.
- `BACKUP`: lê exclusivamente `CODMODULO+CODJAR`, calcula SHA-256 e envia os bytes
  internamente ao MCP. O MCP confere e salva o arquivo privado antes da escrita.
  Base64 não aparece no retorno ao agente nem no audit log do MCP.
- `INSPECT`: lê o BLOB atual e calcula SHA-256, sem devolver bytes.
- `RESET_EVENTS`: invalida EntityListenerDelegator e reinicia as entidades
  indicadas em ENTITIES, localmente e nos pares do cluster. Exige ACKs de todos
  os nós; não grava TSIEVP, não invalida JAR e não executa regra de negócio.
  O REGISTER anuncia a capacidade RESET_EVENTS. Componente antigo sem essa
  operação não permite confirmar o cache dos novos fluxos de eventos.
- `ACTIVATE`: exige checksum, classes e topologia; invalida o módulo local e nos
  pares registrados, verifica o classloader real em cada nó e exige todas as ACKs.
  Executa o tratamento de ações agendadas e clearCache pelas APIs nativas.

O protocolo é `DM_MCP_ACTIVATION_V1:` seguido de JSON na mensagem informativa
do serviço (status nativo 2). O MCP valida esse protocolo e não usa apenas HTTP 200
ou status 1 como prova de ativação. Não executa a ação de negócio para testar.

## Verificação de carregamento

No fonte 4.14, `CustomModuleLoader.getClass()` inicializa blocos estáticos. Para
verificação passiva, o componente acessa o classloader real e chama
`Class.forName(nome, false, loader)`. Confere o SHA-256 do JAR de origem da classe
carregada com o BLOB esperado. Não executa construtor nem método de negócio.

O acesso a `getModule` e ao campo `classLoader` é privado, dependente da versão.
Se essas APIs mudarem ou o servidor negar acesso, o componente falha explicitamente;
não substitui por uma checagem superficial de nome ou por classloader independente.
Uma classe carregada do pai, de outro JAR ou de versão anterior não é confirmada.

A invalidação afeta carregamentos posteriores. Objetos já em execução não são
substituídos, e o componente não interrompe jobs em curso. Agendar a implantação
conforme os requisitos operacionais do módulo. Esta verificação não prova que toda
a lógica de negócio ou cada dependência opcional foi exercitada.

## Recuperação e rollback

Com configuração habilitada, o upload exige `classesEsperadas` e SHA-256 completo.
O MCP valida o candidato antes de chamar o ERP, preserva o anterior e registra um
`deploymentId`. Estados são persistidos antes da escrita e entre as etapas.

- Cliente MCP perdeu a resposta antes do UUID: `mge_modulo_listar_deploys` localiza
  os registros recentes por módulo/JAR e SHA-256, sem consultar o ERP nem reenviar.
- Timeout do upload: estado `write_unknown`; **não reenviar**. Chamar
  `mge_modulo_ativar_jar` com o deploymentId. Se o BLOB já tiver o checksum esperado,
  a ferramenta retoma a ativação; caso contrário, bloqueia sem regravar.
- Nó sem confirmação: estado `activation_pending`. Há no máximo duas tentativas
  automáticas apenas quando faltam ACKs e não há erros explícitos. Nunca repete
  upload ou login. Corrigir registro/topologia e retomar pelo deploymentId.
- Reinício de entidade com falha: `entities_pending`, com os nomes pendentes.
- Rollback explícito: `mge_modulo_reverter_jar`, informando deploymentId e classes
  do JAR anterior. Confere backup e BLOB atual, bloqueia se uma outra versão foi
  implantada, restaura o anterior e executa o mesmo processo de ativação.
- JAR sem versão anterior: remoção não é automática. A ferramenta informa a ausência
  de backup; a decisão de remover deve seguir o procedimento do ERP.

Backups e estados ficam em `var/module-deployments/<UUID>/`, com diretórios 0700
e arquivos 0600, fora do Git. O armazenamento contém código proprietário e precisa
de proteção e backup operacional. Não há expurgo automático dos JARs anteriores.
`mge_modulo_status_deploy` consulta somente o registro local; não prova que o ERP
permaneceu naquele estado após outra implantação. Evitar implantações concorrentes
do mesmo módulo e não remover o diretório de estado enquanto houver recuperação pendente.

## Limites do cluster

A Social exige os nomes exatos de todos os membros na configuração. A topologia
é conferida antes e depois da ativação; ausência de ACK, erro de classe ou mudança
de membros impede sucesso global. O coordenador faz a ativação local, pois o bus
nativo ignora eventos originados pelo próprio nó. Os pares respondem pelo mapa
distribuído com UUID de correlação, checksum e classes verificadas.

O serviço nativo de reinício das entidades é chamado depois de confirmar os caches.
Ele possui seu próprio mecanismo de propagação para entidades filhas/cluster;
as ACKs do ativador confirmam o módulo Java, não uma instrumentação de cada
reinício de entidade em cada nó. Essa propagação também exige validação no ambiente.
