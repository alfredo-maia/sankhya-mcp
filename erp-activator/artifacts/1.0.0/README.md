# Ativador Java 1.0.0

Versão histórica: exige a autorização pela propriedade JVM. Para instalar ou atualizar pelo controle nativo do ERP, use a [versão 1.1.0](../1.1.0/README.md). O binário e o checksum abaixo foram preservados.

[JAR](dm-mcp-module-activator-1.0.0.jar) · [SHA-256](dm-mcp-module-activator-1.0.0.jar.sha256) · [Metadados do build](build-info.json) · [Instalação](../../README.md)

Artefato compilado para Java 8 contra as bibliotecas 4.35b448 identificadas em `build-info.json`. Contém somente as classes do ativador; as bibliotecas licenciadas do ERP não são redistribuídas.

No GitHub, abra o arquivo JAR e use **Download raw file**. Depois do download, confira a integridade no diretório dos dois arquivos:

```bash
sha256sum -c dm-mcp-module-activator-1.0.0.jar.sha256
```

Depois de baixar, siga o [passo a passo de instalação](../../README.md): ele mostra a autorização dos usuários, o módulo, o botão, o registro dos nós e a cópia local no servidor MCP. A instalação e a validação funcional no ERP continuam nas [pendências da entrega](../../../docs/status.md).

O diretório `dist/` continua sendo uma saída local de build. Esta pasta guarda o artefato publicado e seu checksum; uma nova compilação não deve substituí-lo silenciosamente.
