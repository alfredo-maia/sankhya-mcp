# Operação e recuperação

[Início](../README.md) · [JARs](jars.md) · [Eventos](events.md)

Se a resposta tiver `gravadoNoBanco=true`, confira a recarga antes de repetir qualquer escrita. Os [exemplos de retomada pelo agente](usage.md#5-se-ficou-pendente) ajudam a escolher o próximo pedido.

## Níveis de confirmação

| Nível | Evidência necessária |
|---|---|
| Processo disponível | `/health` e negociação MCP. |
| Ferramenta carregada | `tools/list` e schema da versão esperada. |
| Operação preparada | Resultado `dryRun=true`. |
| Dados gravados | Confirmação do serviço e/ou conferência explícita do registro/BLOB. |
| Módulo ativado | Confirmação do classloader e checksum nos nós esperados. |
| Eventos recarregados | Confirmação de `RESET_EVENTS` nos nós esperados. |
| Negócio validado | Evidência funcional e aprovação de QA, conforme a demanda. |

Merge de PR, reinício do gateway, cadastro de botão e listagem de classes não são evidências intercambiáveis.

## Confirmar a versão do conector

Após atualizar o código, os processos upstream já abertos podem continuar com a versão anterior. O gateway reutiliza esses processos; apenas abrir outra sessão HTTP pode não substituí-los.

Programe a recarga do processo responsável pelo gateway quando necessária e renove a conexão/cadastro do cliente MCP para atualizar os schemas. Confira `tools/list` e um dry-run. Reiniciar o MCP não invalida o classloader do ERP.

O arquivo [sankhya-mcp-http.service](../sankhya-mcp-http.service) é uma referência da implantação original e contém caminhos específicos. Não presuma que ele seja a unidade ativa de outra instalação; identifique o processo/unidade antes de operar.

## Resposta perdida ou falha parcial

No fluxo gerenciado, o estado local é registrado antes da escrita e entre etapas. Se o cliente perdeu a resposta antes do UUID, consulte `mge_modulo_listar_deploys` e localize a operação pela chave e SHA-256.

| Estado | Próximo passo |
|---|---|
| `prepared` | Arquivo validado e backup preparado; não é confirmação de escrita. |
| `writing` / `write_unknown` | Conferir o BLOB antes de qualquer reenvio. |
| `blob_verified` | O BLOB corresponde ao checksum esperado; ativação pode estar pendente. |
| `activating` / `activation_pending` | Retomar a ativação pelo deploymentId. |
| `entities_pending` | Conferir as entidades cuja recarga falhou. |
| `complete` | As etapas verificadas do fluxo terminaram; não substitui QA funcional. |

Os estados refletem o registro local. Outra implantação pode ter alterado o ERP depois. A ferramenta de retomada confere novamente o BLOB; a ferramenta de status local não faz essa consulta.

`gravadoNoBanco` pode ser `null` quando a resposta não permitiu confirmar o resultado. Não interprete isso como prova de que nada foi gravado.

## Retomar e reverter JAR

- `mge_modulo_ativar_jar`: lê o BLOB, exige o SHA-256 esperado e retoma ativação/recarga. Não reenvia o arquivo.
- `mge_modulo_reverter_jar`: restaura explicitamente o backup anterior e ativa a versão restaurada. Exige as classes esperadas da versão anterior e bloqueia se encontrar outra versão no banco.
- Sem JAR anterior, não há remoção automática de um JAR novo.

Há no máximo duas tentativas automáticas de ativação quando faltam confirmações e não há erros explícitos. A escrita do JAR e o login não são repetidos por esse fluxo. Métodos nativos legados podem ter sua própria revalidação de sessão; não confunda as políticas.

Backups/estados ficam em `var/module-deployments/<UUID>/`, ou no diretório configurado, com arquivos privados. Não entram no Git e não são removidos automaticamente. Preserve-os enquanto houver recuperação pendente.

## Eventos gravados com cache pendente

Se houver `gravadoNoBanco=true` com `cacheEventos.confirmado=false`, confira `TSIEVP` antes de repetir qualquer criação/edição. Use `mge_dd_reiniciar_cache_eventos` para retomar somente a recarga após corrigir a instalação/registro do componente.

Se o ID da criação não foi conferido, consulte pela instância, descrição e configuração. O conector não inventa uma chave nem desfaz silenciosamente um registro já gravado. Uma alteração isolada não faz troca em lote nem desativa automaticamente o evento anterior.

## Cluster

`REGISTER` informa `cluster`, identidade e membros detectados. Configure os nós esperados a partir dessa evidência e registre o componente por acesso direto em cada nó. Uma chamada pelo balanceador não representa todos os membros.

Depois de reiniciar o ERP, o registro em memória precisa ser refeito. Nó ausente, classe incorreta, checksum divergente ou mudança de topologia impede confirmação global. A detecção de cluster não seleciona automaticamente cliente/perfil: consulte [configuração](configuration.md).

## Diagnóstico por sintoma

| Sintoma | Conferir |
|---|---|
| Falha de login / usuário bloqueado | Perfil, URL, origem da credencial e fallback. Parar antes de nova tentativa. |
| HTTP 401/403 | Autenticação do gateway ou sessão/permissão do ERP, conforme o endpoint que respondeu. |
| HTTP 413 | Cliente, gateway, proxy e serviço; o tamanho muda entre base64 e bloco DMEXE. |
| `ENOENT` | Se o caminho pertence ao runtime do agente ou ao servidor MCP. |
| Hash divergente | Arquivo revisado e checksum completo. Não substituir o hash esperado silenciosamente. |
| DMEXE recusada | Mensagem decodificada, permissões, ponte/PLSQL CLOB e versão do banco. |
| Evento gravado sem efeito | CONFIG, cache de eventos e evidência funcional; não basta `ATIVO=S`. |
| Ativador respondeu para outra chave de JAR | Comparar os valores de módulo/CODJAR e os tipos do retorno. Versões antigas do MCP confundiam os textos `"42"`/`"1"` com números diferentes. Chaves realmente divergentes continuam bloqueadas. |
| Classe/versão antiga | Cache do módulo, origem da classe e confirmação de cada nó. |
| Ferramenta com descrição antiga | Processo upstream/cadastro do cliente ainda não renovado. |

O logger oculta `conteudoBase64` do JAR, mas outros argumentos podem ser registrados. Trate logs, cookies e backups como dados privados; não publique arquivos operacionais em issues ou PRs.

## Chave do ativador em texto

A biblioteca `JSONObject(Map)` usada pelo ativador serializa os campos Java `BigDecimal` como strings JSON. Assim, uma resposta com `codModulo="42"` e `codJar="1"` pode corresponder exatamente ao pedido numérico `42`/`1`.

O MCP valida e normaliza exclusivamente esses dois identificadores antes de compará-los. Aceita inteiros positivos seguros ou strings decimais canônicas equivalentes. Campos ausentes, booleanos, objetos, frações, notação científica, valores fora do intervalo seguro e chaves diferentes são recusados. A correção funciona com o ativador 1.1.0 instalado e não exige novo JAR.

No upload gerenciado, a conferência da chave já ocorre no `BACKUP`, antes do envio DMEXE e da persistência de `state.json`. Uma recusa nessa etapa pode deixar a lista de deploys vazia mesmo com o serviço nativo respondendo normalmente. Não interprete isso como recusa de permissão do ERP nem como falha de cache. Confira o BLOB existente e o arquivo revisado antes de retomar o fluxo autorizado. Depois de atualizar o MCP, reconecte o cliente para renovar o processo upstream.

## Distinguir um erro antigo de uma nova tentativa

Correlacione o horário e o SHA-256 do upload no audit log do MCP com o relato do agente. A mensagem atual de chave divergente informa as chaves esperada e recebida; um relato genérico de uma rodada anterior não comprova que o erro se repetiu após a atualização. O backup pode ser conferido sem reenviar o artefato, inclusive com `exists=false` em módulo vazio.

Para tamanho de coluna ou recusa de `Campo`, consulte [Campos do Construtor](fields.md). São verificações separadas do ativador e do cache.
