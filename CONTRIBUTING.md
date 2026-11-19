# Contribuir

[Início](README.md) · [Testes](docs/testing.md) · [Estado da entrega](docs/status.md)

## Escopo das alterações

Separe problema, comportamento e validação. Mudanças em conexão, política de escrita, DMEXE ou cache precisam explicar o efeito observável para o usuário do MCP e o limite das evidências disponíveis.

Para tabelas/campos de tela, mantenha o Dicionário de Dados coerente usando as ferramentas do Construtor. Não transforme um serviço genérico em um caminho alternativo para ignorar essa regra.

## Validação

Execute `npm test` antes de publicar alterações de código e registre os resultados. Durante alterações no ativador, `npm run test:activation` executa os quatro cenários relacionados. O workflow Testes MCP também executa a suíte nos PRs. A [documentação de testes](docs/testing.md) explica os pré-requisitos da suíte completa e do build Java.

Para mudanças somente documentais, confira links relativos, exemplos JSON, variáveis e comandos contra o código atual. Não é necessário testar uma escrita real no ERP para revisar documentação.

Não registre aprovação funcional sem evidência. Testes com mocks, dry-run, processo saudável, gravação confirmada e execução de regra são resultados diferentes.

## Pull requests

Use `main` como destino da integração final. Se uma entrega depender de outra branch, declare a dependência e revise a base quando ela for integrada. Um PR mesclado em uma branch intermediária não garante publicação na principal.

O título deve descrever o resultado final. A descrição deve conter o problema, o comportamento, a validação e as pendências de instalação. Se o escopo mudar, atualize título e descrição; não acumule um diário de tentativas anteriores.

Mantenha o PR em rascunho quando houver instalação, compatibilidade ou validação pendentes relevantes para sua entrega. Esta orientação não autoriza merge, implantação ou gravação em outro sistema.

## Arquivos locais

Não versionar `.env`, cookies, tokens, logs, backups, configuração real do ativador, bibliotecas licenciadas do ERP ou saídas locais de build. Os binários publicados explicitamente em `erp-activator/artifacts/<versão>/` são acompanhados de checksum e metadados; não os substitua silenciosamente. Use os exemplos com placeholders e explique onde a configuração privada é carregada.

Ao compartilhar um diagnóstico, remova credenciais e payloads proprietários. O logger do conector não é um filtro genérico de todos os dados sensíveis.
