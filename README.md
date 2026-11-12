# Sankhya MCP (`sankhya_mcp`)

Servidor **MCP (Model Context Protocol)** que expõe o Sankhya ERP (via `mge/service.sbr` e EJBs remotos) como um conjunto de *tools* para agentes de IA (Claude Desktop, Hermes Agent, etc.), com login automático, guard-rails de escrita e auditoria completa.

## Upload de JAR a partir de outro computador

O upload de JAR (`mge_modulo_upload_jar`) e a alteração de botão de ação
(`mge_tela_editar_botao`) agora usam a ponte **DMEXE** no Oracle, por
`CRUDServiceProvider.saveRecord` da entidade DMEXE. O fluxo anterior de JAR,
via `DatasetSP.save`, era recusado pelo ERP nas sessões deste conector.
Criação e remoção de botões continuam nas ferramentas nativas existentes.

Requisitos: DMEXE já instalada, campo PLSQL capaz de receber CLOB e permissão
para executar os blocos PL/SQL. O MCP não instala nem altera a ponte.
A mudança foi validada com HTTP simulado; não comprova compatibilidade com a
implementação da ponte em cada cliente. Faça a validação em homologação antes
de usar em produção.

JAR: decodifica a entrada, valida o SHA-256 quando informado, reconstrói o BLOB
com blocos hexadecimais de até 2000 bytes e grava TSIJAR numa única chamada.
Usa exatamente CODMODULO + CODJAR informados, incluindo JAR novo. Não renumera
silenciosamente o CODJAR. Confere o tamanho na transação, sem afirmar que leu o
checksum do BLOB persistido. O payload enviado ao ERP tem aproximadamente o
dobro do tamanho do JAR, mais instruções; o limite do proxy/ponte também se aplica.
Não há retry automático em erro HTTP, sessão expirada ou timeout.

Botão: altera apenas IDBTNACAO informado, permite somente campos conhecidos e
grava CONFIG como XML no CLOB (sem persistir base64). Botão inexistente é erro.
Dry-run não consulta nem grava no ERP; escritas continuam sujeitas a confirm e
SANKHYA_ALLOW_WRITE. Os bytes do JAR não entram no preview, audit log ou retorno.

**Reinício automático de entidades:** depois de editar um botão, o MCP chama
TelasAdicionais.restartEntity para sua NOMEINSTANCIA. Se ela mudar, reinicia a
entidade anterior e a nova. A descoberta anterior à edição é obrigatória:
se falhar, nenhuma escrita DMEXE é enviada.

Depois de gravar um JAR, consulta os vínculos do módulo em TSIBTA (CODMODULO
ou javaCall de CONFIG) e TSIEVP (javaCall de CONFIG) e reinicia cada
NOMEINSTANCIA distinta. Reconhece aspas simples/duplas e espaços nos atributos;
um módulo 42 não casa com 420. Usa o serviço nativo, que também processa as
entidades filhas. Sem vínculo, não chama o reinício.

O retorno reinicioEntidades lista entidadesEncontradas, reiniciadas, falhas e
concluido. Erro de descoberta/reinício após a escrita retorna isError com
gravadoNoBanco=true, sucessoParcial=true e naoRepetirGravacao=true. Não reenvie
o JAR nem repita a edição por falha de recarga: corrija a causa e use
mge_tela_reiniciar_entidade somente para os nomes pendentes. Nenhuma recarga
é feita se a DMEXE falhar, ou durante dry-run. Falhas em uma entidade não
impedem a tentativa nas demais; não há retry automático ou novo login no
serviço de reinício.

**Ativação:** SQL direto não dispara os listeners Jape. Em especial, não executa
ArquivoModuloListener, a invalidação de CustomModuleLoader nem a atualização dos
caches de ações agendadas. Sem o ativador gerenciado, o retorno sinaliza ativacaoRuntimeConfirmada=false.
A escrita no banco não equivale à ativação do JAR: valide a recarga pelo
procedimento operacional do ERP. Reiniciar uma entidade não comprova a limpeza
do cache do módulo Java. Reabra a tela para conferir alterações de botão.

## Eventos programáveis via DMEXE

`mge_dd_criar_evento`, `mge_tela_editar_evento` e
`mge_dd_ativar_desativar_evento` agora gravam TSIEVP pela ponte DMEXE.
Preservam dry-run e o controle de escrita. Não alteram JARs nem fazem troca
em lote de eventos. Remoção continua no serviço nativo existente.

Criação usa `STP_KEYGEN_TGFNUM('TSIEVP',1,'TSIEVP','NUEVENTO',0,...)`, o mesmo
contrato do gerador nativo de chave automática, e depois confere o ID pela
instância, descrição e configuração. Não inventa NUEVENTO nem usa MAX+1 para
a chave. Há trava curta NOWAIT de TSIEVP e bloqueio de descrição duplicada
na mesma instância. A procedure nativa é autônoma: pode consumir números
mesmo se a inserção depois falhar. Se o gerador não estiver disponível, falha
sem fallback de numeração manual.

CONFIG é CLOB com XML cru. O banco valida o XML com SYS.XMLTYPE, a chamada
RJ/SP e a existência do módulo Java antes de gravar. Não aceita DTD/entidades
externas. Referência: [Oracle XMLTYPE](https://docs.oracle.com/en/database/oracle/oracle-database/19/arpls/XMLTYPE.html).
O novo fluxo foi testado com HTTP simulado; a procedure e o XML DB precisam
ser conferidos na versão instalada do cliente.

O EventoProgramavelListener nativo chama EntityListenerDelegator.resetListeners.
SQL direto não dispara esse listener, e o fonte 4.14 de restartEntity não faz
essa limpeza explícita. Por isso a operação grava, reinicia a instância e
solicita `RESET_EVENTS` ao componente Java para cada nó esperado. O retorno
`cacheEventos.confirmado` informa o resultado. Sem componente instalado ou
com qualquer nó pendente, devolve sucesso parcial (`isError=true`) com
`gravadoNoBanco=true`, a chave conhecida e `naoRepetirGravacao=true`.

**Não repita a criação/edição por falha de cache.** Confira TSIEVP antes de
qualquer nova tentativa e use `mge_dd_reiniciar_cache_eventos` somente para
retomar a recarga. Se a conferência do ID falhar, a gravação pode ter ocorrido;
o retorno não inventa um NUEVENTO. Nenhuma operação desativa automaticamente
eventos antigos. O ATIVO no banco e o reset confirmado não substituem o teste
funcional nem a aprovação de QA. Os eventos 597/598 e módulos 247/262 citados
na demanda não foram alterados pelos testes desta implementação.

## Ativação gerenciada — Social em cluster e RM com nó único

O pacote `erp-activator/` adiciona backup privado do JAR anterior, validação
ZIP/CRC antes da escrita, checksum do BLOB persistido e ativação confirmada
pelo classloader real do ERP. Na Social exige confirmação de todos os nós
configurados; na RM exige o nó único. Não inicializa blocos estáticos da
classe de negócio durante a verificação.

O componente está preparado para instalação; não foi instalado nos ERPs.
Consulte [instalação, compatibilidade e recuperação](erp-activator/README.md).
Sem configuração habilitada, o fluxo anterior continua com a indicação de
ativação não confirmada. Não habilite antes de instalar/registrar o componente
nos nós corretos e validar a versão do ERP.

Com o ativador habilitado, `mge_modulo_upload_jar` exige SHA-256 revisado e
`classesEsperadas`. Retorna `deploymentId`; se houver falha, não reenvie o JAR.
Use `mge_modulo_ativar_jar` para verificar o BLOB e retomar a ativação, ou
`mge_modulo_reverter_jar` para rollback explícito do backup. A leitura local
`mge_modulo_status_deploy` mostra o estado salvo, sem consultar o ERP.
Se o cliente perdeu a resposta antes do UUID, `mge_modulo_listar_deploys` permite
localizar o registro pela chave e SHA-256, sem repetir o upload.
O registro `mge_modulo_registrar_ativador` precisa ocorrer em cada nó após
instalação/reinício do ERP; acesso único pelo balanceador não basta.

Backups/estados ficam fora do Git, com permissões privadas. Não há reenvio
nem novo login automático. Apenas a etapa de ativação pode repetir no máximo
duas vezes se faltarem confirmações de nós e não houver erros explícitos.

No Multica, use a ferramenta **`mge_modulo_upload_jar_local`** publicada pelo
conector do agente. Não exige clone, npm ou script no repositório PIX.

```json
{
  "caminhoArquivoCliente": "C:\\projeto\\build\\libs\\artefato-revisado.jar",
  "codJar": 1,
  "codModulo": 260,
  "sha256Esperado": "HASH_REVISADO_COMPLETO_DE_64_HEX"
}
```

Os IDs acima são ilustrativos: use os IDs e o hash aprovados na demanda.
O caminho pertence ao runtime do agente (Windows ou Linux). O conector lê os
bytes e os transmite diretamente, sem base64 na conversa. Sem `confirm`, faz
somente dry-run. Hash divergente, arquivo ausente ou acima de 25 MiB bloqueiam
o envio. Para gravar, `confirm: true` continua exigindo autorização e rollback.

O arquivo `agent-env-bridge.cjs` é distribuído no cadastro MCP do agente como
`node -e <conteúdo> <perfil>`; não precisa existir no Windows. A ferramenta local
é adicionada pelo conector, não pelo gateway remoto. Mudanças no cadastro são
carregadas em uma nova execução/conexão MCP. O Environment SNK_* é preservado.
Teste sem ERP: `node tests/agent-env-bridge.test.js`.

O fluxo de escrita usa DMEXE e não depende de upload multipart nem de referência
na sessão. O bloco binário é enviado uma única vez e sem repetição automática.
O sucesso do serviço ainda exige QA no ERP e validação de runtime.

Se o agente não consegue montar o base64 completo nos argumentos, execute no
terminal do cliente (com as dependências deste projeto e o Environment `SNK_*`
do agente disponível):

```bash
node scripts/upload-jar-client.js --file /caminho/artefato-revisado.jar --profile sankhya-social-homologacao-interno --cod-jar 1 --cod-modulo ID_CONFIRMADO --sha256 HASH_REVISADO_COMPLETO
```

Substitua os IDs e o hash pelos valores revisados. O script lê o arquivo e
envia o base64 pelo SDK diretamente ao gateway; o conteúdo não passa pela saída
do terminal nem pelos argumentos gerados pelo modelo. Não exige pasta no servidor
MCP. Usa `SNK_GATEWAY_URL`, `SNK_GATEWAY_TOKEN`, `SNK_AGENT_ID`, `SNK_ALLOW_WRITE`
e `SNK_SOCIAL_HOMOLOGACAO_INTERNO_URL/USER/PASS` já configurados no Environment.
Sem `--confirm`, executa somente dry-run. Confira hash, tamanho e destino;
adicione `--confirm` somente após autorização de escrita e rollback definido.
O script não confirma nem cria backup do registro existente.
Validação sem ERP: `node tests/upload-jar-client.test.js`.

O guia `sankhya://guides/upload-jar` é publicado em `resources/list` e pode
ser consultado com `resources/read`, tanto via stdio como pelo gateway HTTP.
A descrição da ferramenta aponta para esse guia. O cliente decide se consulta
resources; a orientação essencial também permanece na ferramenta e no erro ENOENT.
Validação do recurso nos dois transportes: `node tests/resources.test.js`.

`mge_modulo_upload_jar` aceita exatamente uma origem: `caminhoArquivoLocal`
(arquivo no disco do servidor MCP) ou `conteudoBase64` com `nomeArquivo`.
Para clientes Windows/remotos, envie os bytes em base64 puro, até 25 MiB
decodificados. O servidor decodifica e reconstrói o BLOB via DMEXE; o base64
nunca é persistido diretamente no campo do ERP e é omitido dos logs. Arquivos maiores continuam disponíveis pela origem de caminho local.

25 MiB correspondem a 26.214.400 bytes; o gateway aceita JSON até 36 MiB e o
stdio do servidor/gateway aceita mensagens até 40 MiB. O cliente e qualquer
proxy intermediário também precisam acomodar o base64 (cerca de 33,34 MiB
no limite). Erros de upload retornam `ALERTA_UPLOAD_JAR` com causa e orientação
de correção; excesso de corpo HTTP retorna 413 com orientação. Falhas durante
gravação exigem conferir o estado do ERP antes de repetir. Detalhes no resource.

Informe `codJar`, `codModulo` e, preferencialmente, `sha256Esperado` com os 64
caracteres do hash revisado. Um hash divergente bloqueia a chamada. Omita
`confirm` para dry-run: o retorno inclui nome, tamanho e SHA-256 dos bytes.
No Windows, o cliente pode obter o conteúdo e hash com PowerShell:

```powershell
$jarPath = 'build/libs/integracao-pix-social-28_10_2026-18_59.jar'
$jarBase64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path $jarPath).Path))
$jarSha256 = (Get-FileHash -LiteralPath $jarPath -Algorithm SHA256).Hash.ToLowerInvariant()
```

Passe `$jarBase64` em `conteudoBase64`, o nome do JAR em `nomeArquivo` e o
hash revisado completo em `sha256Esperado`. A ferramenta não executa comandos
PowerShell enviados como texto. Após atualizar o código, reinicie o processo
MCP e renove a conexão do cliente para carregar o novo schema.

Validação sem acesso ao ERP: `node tests/modulo-upload.test.js`,
`node tests/dmexe.test.js`, `node tests/construtor-telas-crud.test.js`
e `node tests/entity-restart.test.js`.
As rotinas de LOB seguem a referência Oracle de
[DBMS_LOB](https://docs.oracle.com/en/database/oracle/oracle-database/19/arpls/DBMS_LOB.html)
e [UTL_I18N](https://docs.oracle.com/en/database/oracle/oracle-database/19/arpls/UTL_I18N.html).

## CRUDServiceProvider.saveRecord: corpo e PK devolvida

O guia `sankhya://guides/save-record` (resources/read) descreve o corpo XML e
JSON do saveRecord e como ler a PK gravada. Foi extraído do fonte 4.14
(`CRUDServiceProviderBean.saveRecord`, `CRUDUtils`, resposta real dos testes
do Sankhya) e da doc oficial de `DatasetSP.save`
(https://developer.sankhya.com.br/reference/post_salve). Pontos principais:

- `<entity path=""><fieldset list="..."/></entity>` é obrigatório. A PK raiz
  sempre volta em `responseBody/entities/entity`.
- Sem `<key>` = inclusão; `<key>` completa = alteração, ou inclusão com essa
  PK se ela não existir (upsert).
- A FK do pai vai em `<foreingKey>` (grafia do Sankhya). `foreignKey` é ignorado no saveRecord.
- No `DatasetSP.save` só voltam os campos de `fields`. Inclua a PK neles.

`mge_generic_raw_service` com `CRUDServiceProvider.saveRecord` traz `avisos`
sobre o corpo no dry-run e devolve `registrosGravados` (registros com a PK)
depois da gravação. Escrita só com autorização de escrita da fase.
Validação sem ERP: `node tests/save-record.test.js`.

## Funcionalidades

- **Sessão/login automático** (`MobileLoginSP.login`) com re-login transparente quando a sessão expira.
- **Consultas**: `DbExplorerSP.executeQuery` (SQL livre, somente SELECT), `crud.find`, `CRUDServiceProvider.loadRecords`.
- **Escrita com guard-rail obrigatório**: toda tool de escrita é *dry-run* por padrão — só executa de fato com `confirm: true` — além de um kill-switch global (`SANKHYA_ALLOW_WRITE=false`) que desabilita todas as escritas no servidor.
- **Dicionário de Dados / Construtor de Telas**: criação/edição/remoção de tabelas e campos personalizados (`AD_*`), vínculos entre entidades.
- **Menu / Lançadores**, **Eventos Programáveis**, **Botões de Ação**, **Ações Agendadas**, **Preferências (TSIPAR)**.
- **Dashboards e Gadgets** (`DynaDashboardBuilderSP`, `DynaGadgetBuilderSP`): leitura de layout de dashboard e extração do XML de configuração de gadgets (grid, gráficos pizza/coluna/linha, cards, HTML5).
- **NFe/Sefaz**, **DMEXE** (ponte PL/SQL), e um *escape hatch* genérico (`mge_generic_raw_service`) para qualquer serviço não mapeado.
- **Log de auditoria** (JSON lines) de toda chamada de tool em `logs/audit.log`.

## Instalação

```bash
npm install
cp .env.example .env   # preencha SANKHYA_MGE_PASS e demais valores
```

## Configuração (variáveis de ambiente)

| Variável | Descrição | Default |
|---|---|---|
| `SANKHYA_BASE_URL` | URL base do Sankhya (`mge/service.sbr`) | `http://192.168.100.99:8380` |
| `SANKHYA_MGE_USER` | Usuário de login | `SUP` |
| `SANKHYA_MGE_PASS` | Senha de login (**obrigatória**, sem default — o servidor não inicia sem ela) | — |
| `SANKHYA_COOKIES_PATH` | Onde persistir o JSESSIONID entre chamadas | `/home/hermes/cookies_sankhya.json` |
| `SANKHYA_LOG_PATH` | Caminho do log de auditoria | `./logs/audit.log` |
| `SANKHYA_ALLOW_WRITE` | Kill-switch global de escrita (`false` desabilita tudo) | `true` |
| `SANKHYA_HTTP_TIMEOUT_MS` | Timeout HTTP (ms) | `20000` |

Nunca commite o `.env` (já está no `.gitignore`) nem coloque senhas/segredos hardcoded no código.

## Uso

```bash
npm start
# ou diretamente:
node index.js
```

Registre como servidor MCP stdio no seu cliente (Claude Desktop, Hermes Agent, etc.) apontando para `node /caminho/para/index.js`.

## Segurança

- Toda tool de escrita segue o padrão *dry-run first*: sem `confirm: true`, apenas retorna o payload que **seria** enviado, sem gravar nada.
- `SANKHYA_ALLOW_WRITE=false` bloqueia qualquer escrita real, mesmo com `confirm: true` — útil para ambientes de demonstração/leitura.
- Toda chamada é logada (tool, argumentos, timestamp) em `logs/audit.log`.
