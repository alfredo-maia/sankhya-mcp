# Configuração

[Início](../README.md) · [Primeiros passos](getting-started.md) · [Operação](operations.md)

Para uma instalação nova, comece por [Instalar e conectar o MCP](getting-started.md). Para configurar os IDs do ativador, siga o [passo 6 da instalação](../erp-activator/README.md#6-prepare-o-servidor-mcp).

## Origem das credenciais

No modelo usado pelos agentes, as credenciais permanecem nas variáveis do ambiente de execução do agente e são enviadas ao gateway pela conexão HTTPS. Não é necessário Infisical nem arquivo central de senhas. Para esse acesso, consulte [perfis de agente](#perfis-de-agente).

O processo stdio recebe variáveis de ambiente. Use `node -r dotenv/config index.js` para carregar um `.env` local; `http-server.js` já importa o carregador.

O suporte ao Infisical permanece no código como opção para conexões diretas. Quando `INFISICAL_CLIENT_ID` e `INFISICAL_CLIENT_SECRET` estão definidos, esse resolvedor tenta o Infisical antes das variáveis diretas. Se a busca falhar, usa o fallback. Para mantê-lo desativado nesse modo, não forneça essas duas variáveis; confira também as variáveis herdadas do processo. No acesso por perfil de agente, o resolvedor já desativa essa consulta e usa a credencial recebida do agente.

O mapeamento de projetos Infisical em [core/config.js](../core/config.js) pertence à implantação atual. Outra instalação precisa revisar esses mapeamentos ou fornecer credenciais diretas sem identidade Infisical no processo.

## Conexão direta

| Variável | Comportamento |
|---|---|
| `SANKHYA_TARGET` | Seleciona o resolvedor; padrão `SOCIAL`. Há tratamento específico para `RM` e `AM`. |
| `SANKHYA_BASE_URL` | URL base para a conexão direta genérica/SOCIAL. Defina explicitamente; o código possui um fallback interno da implantação original. |
| `SANKHYA_MGE_USER` | Usuário da conexão direta genérica/SOCIAL; padrão do código `SUP`. |
| `SANKHYA_MGE_PASS` | Senha da conexão direta genérica/SOCIAL; sem valor padrão. |
| `SANKHYA_MOTA_BASE_URL`, `SANKHYA_MOTA_USER`, `SANKHYA_MOTA_PASS` | Variáveis diretas utilizadas quando o target é `RM`. |
| `SANKHYA_AM_BASE_URL`, `SANKHYA_AM_USER`, `SANKHYA_AM_PASS` | Variáveis diretas utilizadas quando o target é `AM`. |
| `SANKHYA_ALLOW_WRITE` | `false` oculta/bloqueia escritas. O código assume `true` se omitido; o `.env.example` define `false` explicitamente. |
| `SANKHYA_HTTP_TIMEOUT_MS` | Timeout das chamadas ao ERP; padrão `20000` ms. |
| `SANKHYA_COOKIES_PATH` | Arquivo privado de sessão. Sobrescreva em instalações fora do host original. |
| `SANKHYA_LOG_PATH` | Log de auditoria; padrão do código `core/logs/audit.log`. |

O padrão de cookies no código é `/home/hermes/cookies_sankhya_<target>.json`; não é um caminho portátil. O exemplo usa `.runtime/`, ignorado pelo Git. Em clientes MCP, prefira caminhos absolutos para evitar depender do diretório atual.

Variáveis adicionais do resolvedor Infisical: `INFISICAL_SITE_URL`, `SANKHYA_INFISICAL_ENV` e `SANKHYA_ACCESS_MODE`. Veja o código antes de reutilizar os valores de uma implantação em outra.

## Gateway HTTP

| Variável | Padrão/comportamento |
|---|---|
| `SANKHYA_HTTP_HOST` | `127.0.0.1`. |
| `SANKHYA_HTTP_PORT` | `3107`. |
| `SANKHYA_HTTP_TOKEN` | Obrigatória; autenticação Bearer do gateway. |
| `SANKHYA_HTTP_SESSION_IDLE_MS` | `1800000` ms de ociosidade para sessões HTTP. |

O token do gateway não substitui a credencial do ERP. O gateway mantém processos upstream separados por target/ambiente ou chave de agente/perfil/credencial.

Nos acessos por perfil de agente, o pool também separa a permissão efetiva de leitura/escrita. Uma nova sessão que solicita escrita autorizada não reutiliza o processo criado em modo somente leitura; uma sessão de leitura também não herda um processo de escrita. A sessão já aberta conserva o modo inicial: após mudar `SNK_ALLOW_WRITE`, reconecte o cliente MCP.

## Perfis de agente

O acesso `?profile=<nome>` usa [agent-profiles.json](../agent-profiles.json) e verifica os dados recebidos contra o cadastro. A escrita depende do pedido do cliente e, em produção, da política em [prod-write-agents.json](../prod-write-agents.json).

| Dado enviado | Finalidade |
|---|---|
| `Authorization: Bearer …` | Autenticação no gateway. |
| `X-Sankhya-Agent` | Identificação do agente. |
| `X-Sankhya-Url` e `X-Sankhya-User` | Devem corresponder ao perfil aprovado. |
| `X-Sankhya-Password` | Credencial de transporte em base64; base64 não é criptografia. |
| `X-Sankhya-Allow-Write` | Solicitação de escrita; não dispensa a autorização do perfil. |

A ponte [agent-env-bridge.cjs](../agent-env-bridge.cjs) usa `SNK_GATEWAY_URL`, `SNK_GATEWAY_TOKEN`, `SNK_AGENT_ID`, `SNK_ALLOW_WRITE` e as variáveis de perfil `SNK_<PERFIL>_URL`, `_USER`, `_PASS`. O prefixo remove `sankhya-`, converte para maiúsculas e troca hífens por sublinhados.

O cadastro do cliente é específico de cada integração. O arquivo da ponte recebe o perfil em `process.argv[1]` e é usado pelo cadastro existente via `node -e`; não presuma que `node agent-env-bridge.cjs <perfil>` seja equivalente.

## Ativador Java

Copie [module-activation.config.example.json](../module-activation.config.example.json) para um arquivo privado e habilite somente depois da instalação e do registro no ERP.

| Configuração | Uso |
|---|---|
| `SANKHYA_MODULE_ACTIVATION_CONFIG` | Caminho do JSON. Sem ele, procura `module-activation.config.json` na raiz. |
| `SANKHYA_ACTIVATOR_JAVA` | Executável Java usado pelo validador local do JAR; padrão `java`. |
| `clients[<target>]` | A seleção atual usa literalmente o `SANKHYA_TARGET` efetivo. |
| `baseUrl` | Deve corresponder à URL efetiva do processo; evita aplicar a configuração em outro ambiente. |
| `actionId` e `activatorModuleId` | IDs reais do botão e do módulo estável do ativador. |
| `masterEntity` | Instância onde o botão foi cadastrado no Construtor, por exemplo `ModuloAdicional` ou `DMEXE`; enviada como `masterEntityName` ao serviço nativo. |
| `cluster` e `expectedNodes` | Topologia esperada, comparada à resposta do ERP. |
| `stateDir` | Diretório privado dos backups e estados locais. |

O cadastro da ação no ERP não preenche essa configuração automaticamente. Copie o código da lista de ações para `actionId`, a instância para `masterEntity` e o código do módulo que contém o JAR para `activatorModuleId`. Essa configuração não guarda senhas: mantenha as credenciais no ambiente do agente.

### Limite atual dos perfis `AGENT_ENV`

Os upstreams criados por `?profile=` usam `SANKHYA_TARGET=AGENT_ENV`. Portanto, as entradas `clients.SOCIAL` e `clients.RM` do exemplo **não são selecionadas automaticamente** por esses perfis.

Uma entrada `clients.AGENT_ENV` atende somente à URL exata configurada; não representa dois clientes com URLs diferentes. A seleção multicliente do ativador por perfil/URL ainda precisa de integração e validação. Não habilite o exemplo supondo que o nome do perfil ou a detecção de cluster já resolva essa seleção.

Outro limite: a ponte de upload local e o script de upload ainda não encaminham `classesEsperadas`, exigida pelo fluxo gerenciado. Veja [JARs](jars.md).
