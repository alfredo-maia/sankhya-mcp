# Sankhya MCP

Use seu agente de IA para consultar o Sankhya, subir JARs e alterar botões ou eventos. O MCP oferece ferramentas de consulta, Construtor de Telas, dashboards, gadgets, menu, preferências, logs e rotinas do ERP. A escrita depende das permissões do perfil.

## Comece por aqui

Se o MCP já aparece no seu agente, siga esta ordem:

1. [Baixe o JAR do ativador](erp-activator/artifacts/1.2.0/dm-mcp-module-activator-1.2.0.jar). No GitHub, abra o arquivo e clique em **Download raw file**. Baixe também o [checksum](erp-activator/artifacts/1.2.0/dm-mcp-module-activator-1.2.0.jar.sha256).
2. [Instale o ativador no ERP](erp-activator/README.md). O guia mostra o módulo, o botão, o registro na Social/RM e a configuração no servidor MCP.
3. [Use o MCP pelo agente](docs/usage.md). Há exemplos de pedidos para subir um JAR, alterar um botão ou evento e conferir a resposta.

Para consultas, você pode usar o MCP sem instalar o ativador. Se ainda precisa instalar o servidor MCP ou conectá-lo ao agente, siga [Instalar e conectar o MCP](docs/getting-started.md).

## O que vai em cada lugar

| Componente | Onde fica | Para que serve |
|---|---|---|
| Servidor MCP | Servidor Node.js | Recebe os pedidos do agente e chama os serviços do Sankhya, incluindo a ponte DMEXE. |
| JAR do ativador | Módulo separado no ERP; cópia de validação no servidor MCP | Confere o carregamento do novo JAR e limpa o cache de eventos, com confirmação dos nós. |
| Assistente no WhatsApp | Serviço Docker opcional (`whatsapp/`) | Atende consultas somente leitura pelo WhatsApp via Claude Code CLI com fallback automático para Antigravity CLI (`agy`). |

O JAR do ativador fica em um módulo próprio. Os JARs das regras de negócio continuam nos respectivos módulos.

## O que já está disponível e o que falta

O código inclui upload de JAR, criação/edição de botão e criação/edição/ativação de eventos via DMEXE. O ativador acrescenta backup, conferência do arquivo gravado, confirmação por nó, retomada e rollback.

**O ativador ainda precisa ser instalado e validado nos ambientes.** O MCP seleciona o cadastro por perfil e URL de cada cliente. JAR no disco do agente sobe pelo link de uso único do gateway (`mge_modulo_preparar_upload_jar`); veja [JARs](docs/jars.md#arquivo-no-runtime-do-agente-gateway). Subir o JAR sozinho não habilita todo o fluxo.

A entrega do [PR #18](https://github.com/alfredo-maia/sankhya-mcp/pull/18) foi integrada à `main` em 14/11/2026. Correções posteriores podem estar em branches de revisão; consulte o [estado da entrega](docs/status.md) e confira o seletor de branch do GitHub.

## Se o ERP exigir Bearer Token

Com o **opcional de Gateway** ligado na licença, as chamadas passam a exigir um Bearer Token do Autenticador e o ERP responde `O Header 'token' deve conter um Bearer Token gerado pelo Autenticador...`. Configure a autenticação OAuth 2.0 do Gateway no MCP seguindo o [guia do Gateway](docs/gateway.md). As ferramentas `mge_gateway_status` e `mge_gateway_probe` identificam a trava e validam as credenciais. Opcionalmente, o jar 1.2.0 traz a consulta interna (relay `McpRelayAction`), selecionável por `SANKHYA_QUERY_STRATEGY`.

## Se uma operação falhar

Se a resposta tiver `gravadoNoBanco=true`, a gravação ocorreu. Não repita o upload ou a criação para tentar resolver o cache. Confira a pendência no [guia de recuperação](docs/operations.md).

`dryRun=true` indica que a escrita não foi enviada. A confirmação do carregamento e o teste funcional da regra são etapas posteriores.

## Referências

| Quando precisar de… | Abra |
|---|---|
| Variáveis, credenciais e perfis | [Configuração](docs/configuration.md) |
| Bearer Token do Gateway e consulta interna | [Gateway](docs/gateway.md) |
| Argumentos, origem do arquivo e limites | [JARs](docs/jars.md) |
| Tamanho de campos e recusa da entidade Campo | [Campos do Construtor](docs/fields.md) |
| Criação e edição de botões | [Botões](docs/buttons.md) |
| XML e ferramentas de eventos | [Eventos](docs/events.md) |
| Lista de ferramentas | [Ferramentas](docs/tools.md) |
| Falha parcial, retomada ou rollback | [Operação e recuperação](docs/operations.md) |
| Funcionamento interno do ativador ou build | [Referência do ativador](docs/activator-reference.md) |
| Assistente no WhatsApp (Claude + fallback Antigravity) | [Assistente no WhatsApp](whatsapp/README.md) |
| Estrutura do projeto | [Arquitetura](docs/architecture.md) |
| Dados pessoais, LGPD e medição | [LGPD](docs/lgpd.md) |
| Quem vê dado pessoal na conversa: decisão e plano | [Acesso a dados pessoais](docs/acesso-dados-pessoais.md) |
| Como a proteção de dados funciona | [Passo a passo](docs/protecao-dados-passo-a-passo.md) |
| Evidências e pendências | [Estado da entrega](docs/status.md), [testes](docs/testing.md) |
| Alterar o projeto | [Contribuição](CONTRIBUTING.md) |

Credenciais, cookies, logs, configuração real do ativador e backups ficam fora do Git. O [binário publicado](erp-activator/artifacts/1.2.0/README.md) acompanha checksum e metadados; as saídas locais de build não são versionadas.

As operações pela DMEXE precisam do [banco configurado por ambiente](docs/configuration.md#banco-de-dados-por-ambiente): Oracle ou SQL Server. O dry-run informa o banco escolhido. Para ativação gerenciada em SQL Server, use o [ativador 1.2.0](erp-activator/artifacts/1.2.0/README.md).
