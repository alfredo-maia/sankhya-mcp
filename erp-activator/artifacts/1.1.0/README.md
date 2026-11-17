# Ativador Java 1.1.0

[JAR](dm-mcp-module-activator-1.1.0.jar) · [SHA-256](dm-mcp-module-activator-1.1.0.jar.sha256) · [Metadados](build-info.json) · [Instalação](../../README.md)

Esta versão usa a sessão autenticada e o controle de acesso do botão no Sankhya. Não exige configurar uma propriedade na JVM. O SUP é identificado pelo código nativo 0; outros usuários precisam da permissão do botão na tela indicada por `resourceId`. O botão deve estar com Controla Acesso = Sim e apontar para a classe e entidade corretas.

Uma restrição `dm.mcp.moduleActivation.allowedUsers` já configurada pelo administrador continua sendo respeitada. Ela é opcional e não substitui a autenticação nem as permissões nativas.

## Atualizar a versão 1.0.0

1. Baixe este JAR pelo botão **Download raw file** do GitHub e confira o checksum.
2. Pela administração de módulos do ERP, substitua o JAR anterior no módulo do ativador. Mantenha o módulo e o botão existentes; classe, entidade e parâmetros permanecem os mesmos.
3. Execute `REGISTER` pelo acesso direto a cada nó. Confira `activatorVersion=1.1.0`, `authorizationMode=sankhya-button`, `clusterChannel=2` e a capacidade `RESET_EVENTS`.
4. Complete a configuração por perfil no MCP e confira a recarga em um módulo controlado antes de alterar eventos de negócio.

O canal de cluster da versão 1.1 é separado do canal antigo, para que os processadores da 1.0 ainda em memória não recebam as novas operações. Cada nó precisa carregar e registrar a versão nova. Nós ainda na versão antiga não confirmam o fluxo novo.

```bash
sha256sum -c dm-mcp-module-activator-1.1.0.jar.sha256
```

Compilado para Java 8 contra as bibliotecas 4.35b448 descritas nos metadados. As bibliotecas licenciadas do ERP não são redistribuídas. Build e testes locais não comprovam instalação ou compatibilidade funcional no cliente.
