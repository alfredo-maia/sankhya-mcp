# Referência técnica do ativador

[Início](../README.md) · [Instalar o ativador](../erp-activator/README.md) · [Recuperar uma operação](operations.md)

Para instalar o JAR publicado, siga o [passo a passo](../erp-activator/README.md). Compilar é necessário quando você altera o código ou precisa gerar outro artefato.

## Compatibilidade e acesso

O componente é chamado por `ActionButtonsSP.executeJava`. O botão exige `CONTROLAACESSO=S`, sessão autenticada e autorização nativa do botão. O SUP (código 0) segue o acesso administrativo nativo; outros usuários precisam da permissão no domínio `resourceId.IDBTNACAO`. Essa autorização também vale para backup e inspeção. Uma propriedade JVM existente é apenas uma restrição adicional opcional. O componente não expõe um endpoint HTTP próprio.

As APIs foram verificadas no fonte local 4.14 e a compilação usou bibliotecas 4.35b448. `REGISTER` verifica a compatibilidade do classloader na versão instalada. A validação funcional na Social e na RM continua pendente no registro desta entrega.

## Build

Requer JDK com `javac`, `java` e `jar`, Python 3 e bibliotecas locais licenciadas do ERP:

```sh
python3 erp-activator/build.py --libs /caminho/para/libs-do-erp
```

Gera `dist/dm-mcp-module-activator-1.1.0.jar`, SHA-256 e `build-info.json`.
O pacote contém somente nossas classes; não redistribui os JARs do ERP.
O mesmo JAR contém `ArchiveChecks`, utilizado no servidor MCP para validar
estrutura ZIP, CRC, limite expandido e impedir autoatualização antes da gravação.
O teste de bytecode/linkage ocorre depois na JVM real do ERP.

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

## Autorização entre nós

Após autorizar a sessão e o botão na origem, o componente guarda uma delegação temporária no mapa interno do cluster. Os pares conferem UUID, usuário, operação e todos os argumentos contra essa delegação, válida por até 60 segundos e removida ao terminar. Alterar módulo, JAR, hash, classes ou entidades invalida a mensagem; informar apenas um código de usuário no evento não autoriza uma operação.

A versão 1.1 usa o canal e mapa internos V2. O protocolo de resposta ao MCP permanece V1 para compatibilidade. Processadores da versão 1.0 não recebem as operações V2; cada nó precisa registrar o componente novo.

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
