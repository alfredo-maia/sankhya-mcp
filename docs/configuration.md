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
| `SANKHYA_PROFILE` | Perfil completo preservado automaticamente pelo gateway. Em stdio direto, pode ser informado para selecionar `profiles` usando as credenciais já fornecidas ao processo. |
| `profiles[<perfil>]` | Cadastro do ativador por perfil completo, como `sankhya-social-producao-interno`. Usado pelo gateway. |
| `clients[<target>]` | Compatibilidade com conexão direta sem perfil, por exemplo `SOCIAL` ou `RM`. |
| `SANKHYA_PROFILE` | Perfil selecionado pelo gateway; em stdio pode ser informado explicitamente. Não altera a origem das credenciais. |
| `baseUrl` | Deve corresponder à URL efetiva do processo; evita aplicar a configuração em outro ambiente. |
| `actionId` e `activatorModuleId` | IDs reais do botão e do módulo estável do ativador. |
| `masterEntity` | Instância onde o botão foi cadastrado no Construtor, por exemplo `ModuloAdicional` ou `DMEXE`; enviada como `masterEntityName` ao serviço nativo. |
| `resourceId` | Recurso da tela que concede acesso ao botão; necessário para a autorização nativa de usuários diferentes do SUP no ativador 1.1. |
| `cluster` e `expectedNodes` | Topologia esperada, comparada à resposta do ERP. |
| `stateDir` | Diretório privado dos backups e estados locais. |

O cadastro da ação no ERP não preenche essa configuração automaticamente. Copie o código da lista de ações para `actionId`, a instância para `masterEntity` e o código do módulo que contém o JAR para `activatorModuleId`. Essa configuração não guarda senhas: mantenha as credenciais no ambiente do agente.

### Seleção por perfil e URL

O gateway preserva o nome do perfil em `SANKHYA_PROFILE`. O ativador usa `profiles[<nome completo>]` e confere se `baseUrl` corresponde ao ERP da sessão. A URL pode ser informada com ou sem o sufixo `/mge/`.

Social produção, Social homologação e RM/Mota recebem entradas distintas no mesmo arquivo. Cada entrada tem seu botão, módulo e nós esperados. Vários agentes que usam o mesmo perfil consultam o mesmo cadastro; eles não precisam recadastrar o ativador.

Uma sessão com perfil nunca usa `clients.AGENT_ENV` nem outro cliente como fallback. Para conexões diretas sem perfil, `clients.SOCIAL`/`clients.RM` continuam válidos e também exigem correspondência da URL. Registros antigos de implantação sem perfil não são atribuídos automaticamente a uma sessão com perfil.

Depois de atualizar o gateway, reconecte os clientes para que os processos recebam o perfil. Use `mge_modulo_status_ativador`: a consulta é local, funciona em modo leitura e informa a entrada selecionada, IDs e topologia. `configurado=true` confirma a configuração local; a instalação e o registro dos nós no ERP são conferências separadas.

Para iniciar pelo MCP, preencha URL, botão, módulo e entidade, mantendo `enabled=false` e `expectedNodes=[]`. `mge_modulo_registrar_ativador` pode executar REGISTER nesse estado, com confirmação e permissão de escrita. O retorno informa a topologia; confira os nós e preencha `expectedNodes` antes de habilitar. REGISTER não habilita a configuração automaticamente e não grava JARs/eventos. As demais operações continuam exigindo a configuração completa e habilitada.

O cadastro guarda somente metadados operacionais. As senhas continuam nas variáveis do agente. Para acrescentar um cliente, adicione sua entrada em `profiles` usando o [exemplo](../module-activation.config.example.json); mantenha `enabled=false` até preencher e conferir todos os dados. Não use os IDs da Social em outro ERP.

Outro limite: a ponte de upload local e o script ainda não encaminham `classesEsperadas`, exigida pelo fluxo gerenciado. Veja [JARs](jars.md).

## Banco de dados por ambiente

Os caminhos DMEXE de JAR, criação/edição de botão e criação/edição/ativação de evento geram SQL específico do banco. O tipo de banco é independente de cluster e de permissão de escrita.

No gateway, configure `databaseType` em cada entrada de `agent-profiles.json`:

```json
{
  "sankhya-exemplo-producao": {
    "company": "EXEMPLO",
    "environment": "produção",
    "url": "https://erp.example.invalid/mge/",
    "user": "USUARIO",
    "prefix": "SNK_EXEMPLO_PRODUCAO",
    "databaseType": "sqlserver"
  }
}
```

Valores aceitos: `oracle` e `sqlserver`. Confirme o banco com o administrador antes de preencher. Esse metadado não contém senha e não habilita escrita. Depois de mudar o cadastro, reinicie o gateway e reconecte o cliente. O gateway sobrescreve a variável do processo para impedir que um perfil herde o banco de outro.

No gateway legado com `?target=...&env=...`, informe a variável específica `SANKHYA_<TARGET>_<ENV>_DB_TYPE` no processo do gateway (por exemplo `SANKHYA_SOCIAL_PROD_DB_TYPE=oracle`). O valor global não é herdado entre targets. Prefira o acesso por perfil para distinguir clientes e ambientes.

No MCP direto por stdio, defina `SANKHYA_DB_TYPE=oracle` ou `SANKHYA_DB_TYPE=sqlserver` no ambiente desse processo. A variável não seleciona outro cliente nem muda credenciais. Perfis sem banco cadastrado continuam acessíveis para consultas e serviços nativos, mas os caminhos DMEXE citados param antes de enviar uma gravação. O dry-run mostra o campo `banco`.

| Caminho | Oracle | SQL Server (2012 ou superior) |
|---|---|---|
| XML | `XMLTYPE` e `XMLTABLE`; sem `EXTRACTVALUE` | Tipo `xml`, métodos `exist()` e `value()` |
| Texto/binário | CLOB/BLOB com blocos hex UTF-8 | `nvarchar(max)` UTF-16LE / `varbinary(max)` |
| Chave | `STP_KEYGEN_TGFNUM`, parâmetro de saída PL/SQL | Mesma assinatura nativa, sexto parâmetro `OUTPUT` |
| Travas | `FOR UPDATE` / `LOCK TABLE NOWAIT` | `UPDLOCK, HOLDLOCK, NOWAIT` |
| Descoberta de vínculos | Expressão regular sobre CONFIG | XML convertido e comparado pelo módulo |

A ponte DMEXE precisa estar instalada e executar a linguagem do banco correspondente. O MCP não converte o código da ponte instalado pelo cliente, nem migra o banco. Nenhum caminho faz retry ou fallback de escrita para outro dialeto. XML legado inválido no SQL Server faz a descoberta falhar explicitamente: o retorno será parcial, sem reenviar o JAR.

Para ativação gerenciada de JAR em SQL Server, instale o [ativador 1.1.1](../erp-activator/artifacts/1.1.1/README.md); a trava JDBC anterior era exclusiva do Oracle. A preparação bloqueia o upload gerenciado se o componente não declarar compatibilidade. A correção XML de botões/eventos no Oracle não exige substituir um ativador 1.1.0.

A suíte automatizada verifica geração e fluxo com ERP simulado. O caminho SQL Server ainda exige homologação em um banco real; não trate um dry-run como prova de execução.
