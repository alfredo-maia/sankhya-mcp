# Ativador Java 1.1.1

[JAR](dm-mcp-module-activator-1.1.1.jar) · [SHA-256](dm-mcp-module-activator-1.1.1.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Esta versão seleciona a trava do módulo pelo produto da conexão JDBC: `FOR UPDATE` no Oracle e `UPDLOCK, HOLDLOCK, NOWAIT` no Microsoft SQL Server. Mantém a autorização nativa do botão e o protocolo de cluster da 1.1.0.

Para ativação gerenciada em SQL Server, atualize o JAR no módulo estável do ativador e execute `REGISTER` em cada nó. Confira `activatorVersion=1.1.1`, `databaseLockDialects` contendo `sqlserver` e a capacidade `SQLSERVER_LOCK`. O backend bloqueia um novo upload gerenciado em SQL Server se o componente antigo não declarar essa compatibilidade.

A correção XML Oracle acontece no MCP e não exige atualizar o ativador 1.1.0 já instalado. Os testes Java verificam a seleção da trava e o protocolo; não executam operações em um SQL Server real.
