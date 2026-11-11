# Sankhya MCP (`sankhya_mcp`)

Servidor **MCP (Model Context Protocol)** que expõe o Sankhya ERP (via `mge/service.sbr` e EJBs remotos) como um conjunto de *tools* para agentes de IA (Claude Desktop, Hermes Agent, etc.), com login automático, guard-rails de escrita e auditoria completa.

## Upload de JAR a partir de outro computador

> ⚠️ **Bloqueio confirmado em produção (Social, módulo 262) — não repita o upload por este caminho.**
> Quatro tentativas idênticas (14:01, 15:37, 18:32 em 11/11/2026, com três versões diferentes
> deste conector, incluindo depois do fix de mensagem) recusaram com a mesma linha e mensagem:
> `DatasetSPBean.save:595` → `org.cranberry.project.exception.CARuntimeException: Erro interno. Não autorizado.`
> Rede, sessão, arquivo, SHA-256 e formato do corpo já foram descartados como causa — é o próprio
> ERP recusando a gravação de `ArquivoModulo` por esse caminho de API, pelo mesmo mecanismo que já
> bloqueia botão de ação neste cliente (`ValidadorAcessosCrud.checkSaveAcess`, guard que dispara
> para sessão com `isMobileLogin()=true`, que é como este MCP sempre autentica — ver
> `Agent_IA_Sankhya/estudos/upload-jar-modulo-adicional-datasetsp-save-cranberry/ESTUDO.md`,
> seção (h)). **Atualizar este MCP de novo não muda o resultado.** O caminho correto é a tela
> "Módulos Adicionais" no ERP, não este conector.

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

O fluxo de escrita usa multipart com `fitem=S`, valida o bloco `finish=true`
do `SessionUpload.jsp` e salva com `DatasetSP.save`, incluindo nome e PK do JAR.
As duas chamadas usam a mesma sessão fixada. Não há repetição automática nem
novo login entre upload e save. O sucesso do serviço ainda exige QA no ERP;
não equivale à confirmação de checksum do BLOB ou carregamento da classe.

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
decodificados. O servidor decodifica e mantém o fluxo multipart + referência
de sessão; o base64 nunca é persistido diretamente no campo do ERP e é omitido
dos logs. Arquivos maiores continuam disponíveis pela origem de caminho local.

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

Validação sem acesso ao ERP: `node tests/modulo-upload.test.js`.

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
