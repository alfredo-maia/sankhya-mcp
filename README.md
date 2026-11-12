# Sankhya MCP

Servidor [Model Context Protocol](https://modelcontextprotocol.io/) para consultar e operar o Sankhya ERP por ferramentas de IA. Oferece conexão por **stdio** ou **HTTP**, perfis de acesso, confirmação de escrita e integração com módulos Java.

[Começar](docs/getting-started.md) · [Configuração](docs/configuration.md) · [Ferramentas](docs/tools.md) · [Operação e recuperação](docs/operations.md) · [Estado da entrega](docs/status.md)

## O que o projeto oferece

| Área | Recursos |
|---|---|
| Consultas | SQL somente leitura, busca de registros, dashboards, gadgets e logs do ERP. |
| Construtor de Telas | Tabelas e campos adicionais, opções, propriedades, vínculos e menu. |
| Módulos Java | Upload de JAR com conferência de hash, descoberta de vínculos e reinício de entidades. |
| Botões e eventos | Edição de botões e criação/edição/ativação de eventos pela ponte DMEXE no Oracle. |
| Ativação gerenciada | Componente Java opcional para verificar o BLOB, invalidar o módulo e confirmar cada nó. |
| Recuperação | Estado por deployment, backup do JAR anterior, retomada de ativação e rollback explícito. |

As ferramentas expostas dependem do perfil e da política de escrita. O ativador Java exige instalação separada no ERP; a presença do código no Git não comprova que ele esteja instalado ou validado no cliente. Consulte o [estado da entrega](docs/status.md).

**Download do ativador:** [JAR 1.0.0](erp-activator/artifacts/1.0.0/dm-mcp-module-activator-1.0.0.jar) · [Checksum e instruções](erp-activator/artifacts/1.0.0/README.md).

## Começar

Requisitos básicos: **Node.js 18+**, npm e acesso autorizado ao ERP. A ponte DMEXE é necessária para as operações que a utilizam; não é instalada automaticamente.

```bash
npm ci
cp .env.example .env
```

Preencha a URL, o usuário e a senha no arquivo local. O exemplo mantém a escrita desabilitada.

```bash
node -r dotenv/config index.js
```

Esse comando carrega o `.env` e inicia o transporte stdio. `npm start` usa as variáveis já disponibilizadas ao processo; não carrega o `.env` por conta própria.

Para o gateway HTTP, configure também `SANKHYA_HTTP_TOKEN` e execute:

```bash
node http-server.js
```

O gateway carrega o `.env`, escuta por padrão em `127.0.0.1:3107` e expõe `/mcp` e `/health`. O health check indica saúde do gateway, não autenticação ou funcionamento de uma regra no ERP.

Exemplos de cadastro e pré-requisitos completos estão em [primeiros passos](docs/getting-started.md).

## Escrita e ativação são etapas diferentes

| Evidência | O que significa |
|---|---|
| `dryRun: true` | O conector preparou a operação; a escrita não foi enviada. |
| `gravadoNoBanco: true` | O serviço confirmou a gravação ou o fluxo verificou o BLOB, conforme a ferramenta. |
| `ativacaoRuntimeConfirmada: true` | O fluxo gerenciado confirmou o módulo e as classes nos nós esperados. |
| `cacheEventos.confirmado: true` | O componente confirmou a limpeza do cache de eventos nos nós esperados. |
| `validacaoFuncionalConfirmada: false` | A ferramenta não executou nem aprovou o caso de negócio. |

Uma resposta com `isError: true` pode conter **gravação confirmada e recarga pendente**. Não repita uma criação ou um upload antes de conferir o estado. Os procedimentos de retomada estão no [guia de operação](docs/operations.md).

## Documentação

| Guia | Conteúdo |
|---|---|
| [Primeiros passos](docs/getting-started.md) | Instalação, stdio, gateway e credenciais. |
| [Configuração](docs/configuration.md) | Variáveis, perfis e seleção do ativador. |
| [Arquitetura](docs/architecture.md) | Transportes, isolamento e serviços do ERP. |
| [Ferramentas](docs/tools.md) | Grupos de ferramentas e guias publicados pelo MCP. |
| [JARs](docs/jars.md) | Arquivo local/remoto, limites, upload e ativação. |
| [Eventos](docs/events.md) | DMEXE, numeração nativa e cache de listeners. |
| [Operação](docs/operations.md) | Falhas parciais, cluster, retomada e rollback. |
| [Ativador Java](erp-activator/README.md) | Build, instalação no ERP e registro por nó. |
| [Testes](docs/testing.md) | Verificações locais e seus limites. |
| [Contribuição](CONTRIBUTING.md) | Organização dos PRs e revisão. |

## Estado e revisão

O código desta branch reúne a operação via DMEXE e o ativador opcional. A integração com `main` está no [PR #18](https://github.com/alfredo-maia/sankhya-mcp/pull/18), mantido em rascunho enquanto houver revisão e validação pendentes. O histórico e as diferenças entre merge, instalação e validação estão em [estado da entrega](docs/status.md).

Testes locais usam ERP simulado. Eles não substituem a instalação do componente, a validação da versão do Sankhya ou a aprovação funcional de QA.

## Dados locais

Credenciais, cookies, logs, configuração real do ativador, backups e saídas locais de build ficam fora do Git. O binário publicado do ativador fica em `erp-activator/artifacts/`, acompanhado de checksum e metadados. O exemplo de configuração é público; preencha os valores reais somente no ambiente de execução.
