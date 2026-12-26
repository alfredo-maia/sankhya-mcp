# Testes e evidências

[Início](../README.md) · [Estado da entrega](status.md) · [Contribuição](../CONTRIBUTING.md)

## Testes Node sem build do ativador

Depois de `npm ci`, exemplos de verificações locais:

```bash
node tests/tool-policy.test.js
node tests/events-dmexe.test.js
node tests/entity-restart.test.js
node tests/resources.test.js
```

Os testes usam credenciais/sessões fictícias e HTTP/ERP simulado. O teste de recursos também inicia um gateway local de teste para stdio/HTTP e payloads grandes. Não use essas execuções como teste de login ou de gravação em produção.

`module-activation.test.js` requer Java e o JAR versionado 1.1.1 com `ArchiveChecks`. Ele testa a validação real do arquivo e simula as chamadas ao ERP.

## Build e testes Java

Requer JDK, Python 3 e as bibliotecas licenciadas da versão usada pelo build:

```bash
python3 erp-activator/build.py --libs /caminho/para/libs-do-erp
```

O diretório precisa ter as subpastas e os nomes esperados por [build.py](../erp-activator/build.py). O script atual usa APIs locais 4.35b448, compila com alvo Java 8, executa os testes Java e gera JAR, checksum e metadados em `erp-activator/dist/`.

As bibliotecas do ERP são dependências de compilação e não entram no pacote nem no Git. Não há download automático desses arquivos privados.

## Suíte completa

Com Node 24, Java 17 (ou compatível com o JAR Java 8), Python 3 disponível como `python3` e as dependências instaladas:

```bash
npm ci
npm test
```

`npm test` executa todos os arquivos `tests/*.test.js` e as três variações adicionais da ativação. São 25 cenários: a ativação roda em Oracle e SQL Server, com cluster e nó único. Cada arquivo roda em um processo separado; uma falha encerra o comando com código diferente de zero. Configurações de ERP, gateway e Infisical herdadas do terminal são removidas do ambiente dos testes.

Para executar somente os quatro cenários do ativador, incluindo a regressão das chaves em texto:

```bash
npm run test:activation
```

A regressão aceita `"42"`/`"1"` como equivalentes aos números `42`/`1`, exercita backup, upload, retomada e rollback simulados, e verifica que chaves diferentes ou inválidas parem antes da gravação.

O comando mostra o diretório temporário com os logs individuais e `results.json`. Para escolher outro diretório, defina `SANKHYA_TEST_REPORT_DIR` no ambiente do comando.

### Java 17 sem trocar o Java 8 da máquina

Quem desenvolve para o Sankhya costuma ter o Java 8 como padrão. Mantenha-o assim e use o 17 só no comando dos testes:

```bash
JDK17=/caminho/para/jdk-17
JAVA_HOME="$JDK17" PATH="$JDK17/bin:$PATH" npm test
```

Evite `export` no terminal em que você compila para o ERP: uma classe gerada pelo Java 17 em modo padrão não abre no Java 8 (`UnsupportedClassVersionError`). Confira com `javac -version`.

## Validar a entrega pela SPEC

Toda entrega tem uma SPEC em `docs/specs/<issue>-<assunto>.md`, no formato do [contrato](specs/CONTRATO.md). O validador parte do commit, acha a SPEC e roda a prova de cada critério:

```bash
python3 .github/esteira/contrato.py conferir origin/main   # a SPEC é válida?
python3 .github/esteira/contrato.py provar origin/main     # roda as provas e mostra o resultado em JSON
```

- Um commit da entrega precisa terminar com a linha `Spec: docs/specs/<arquivo>.md`.
- A pasta não pode ter mudanças fora do commit.
- O comando `provar` termina com código zero mesmo quando uma prova falha. Leia o campo `passou` de cada uma.
- O workflow do GitHub ainda não chama este validador. Rode-o antes de abrir o PR.

| Etapa | Quem faz |
|---|---|
| 1. Issue e SPEC | Quem pede e quem implementa |
| 2. Código e testes, com `conferir` e `provar` | Quem implementa |
| 3. PR e CI verde | GitHub |
| 4. Parecer sobre o SHA exato | QA independente (`dm_qualidade`); quem implementou não aprova |
| 5. Merge, que publica em produção | Só com autorização da pessoa responsável |
| 6. Validação em uso e fechamento da issue | Pessoa responsável |

## Testes automáticos no GitHub

O workflow [CI/CD](../.github/workflows/ci-cd.yml) roda em PRs, em pushes para `main` e por acionamento manual, com Node 24 e Java 17. Ele executa a suíte do MCP, os testes e o build do portal (com Postgres descartável) e o isolamento entre empresas. Os testes não recebem credenciais do ERP.

**No `main`, depois dos testes, o job `deploy` publica em produção.** Em PR, ele não roda.

Se uma regressão falhar, a verificação do PR falha. Os relatórios e logs dos testes simulados ficam disponíveis como artefato do workflow por sete dias. Exigir esse check para permitir merge depende da proteção de branch do repositório; o workflow não altera essa política.

O build Java completo continua separado, pois requer bibliotecas licenciadas do ERP. A suíte Node usa o JAR versionado com `ArchiveChecks` e não precisa dessas bibliotecas privadas.

## O que é verificado

| Área | Cobertura local |
|---|---|
| Escrita | Dry-run, bloqueio de perfis somente leitura e validação de argumentos. |
| Arquivos | Base64, SHA-256, ZIP/CRC e limites de tamanho. |
| DMEXE | Geração Oracle/SQL Server, reconstrução binária/Unicode, bloqueio de banco ausente, isolamento por perfil e HTTP simulado. |
| Eventos | Chave nativa no bloco preparado, escopo do UPDATE, falhas parciais e retomada do cache. |
| Cluster | Confirmações esperadas, nó ausente, topologia divergente e erros locais. Os testes Java também verificam delegações ausentes, adulteradas e expiradas. |
| Clientes e perfis | Social e RM/Mota no mesmo gateway, conferência de URL, estados separados mesmo em perfis com a mesma URL e compatibilidade de targets diretos. |
| Recuperação | Resposta perdida após commit simulado, backup e rollback. |
| Transportes | Recursos/ferramentas em stdio e HTTP, inclusive dry-run de 25 MiB. |

## O que continua dependente do ambiente

Os testes não executam o PL/SQL gerado no Oracle do cliente, não instalam a DMEXE nem o componente Java e não exercitam regras funcionais de faturamento/PIX. As APIs privadas do classloader, o XML DB, o gerador de chaves e a propagação no cluster precisam de validação na versão instalada.

Ao registrar evidências em um PR, informe comando, resultado e se houve ERP simulado ou acesso real. Aprovação funcional de QA é uma evidência separada; não a deduza do número de testes locais.

## Conferência Oracle em 18/11/2026

Em um ambiente Oracle autorizado, uma consulta com XML constante confirmou `XMLTABLE`. Os cinco blocos gerados para criação/edição de botão, criação/edição de evento e upload de JAR passaram por `DBMS_SQL.PARSE`, sem `DBMS_SQL.EXECUTE`. Não foram executados INSERT/UPDATE de negócio, gerador de chave ou troca de JAR nesse teste.

A conferência cobre compilação e resolução dos identificadores na versão consultada. Ela não prova sucesso de gravação, recarga de caches, clique do botão ou critérios de negócio. O caminho SQL Server tem geração e fluxo simulados aprovados; ainda falta homologação em SQL Server real.

## Conferência da chave em 19/11/2026

A serialização de `BigDecimal` foi reproduzida com a biblioteca JSON do build. Uma consulta `INSPECT` ao ativador 1.1.0 confirmou os dois IDs como strings decimais, sem upload, ativação ou reinício de cache. O parser corrigido validou a chave e os checksums dos artefatos existentes.

O teste `module-activation.test.js` agora usa IDs em texto como resposta padrão do ERP simulado. Os quatro cenários Oracle/SQL Server, com e sem cluster, passaram para upload, retomada e rollback. Também foram verificados IDs numéricos, tipos mistos e recusa de chave divergente ou inválida antes da escrita. Isso não instala o JAR de negócio nem valida o clique do botão.

## Campos e módulo sem JAR

`fields.test.js` verifica a capacidade prevista no dry-run, a recusa de `4000/P` antes de HTTP, o aceite de `4000/T`, o retorno explícito para recusa de Campo e a ausência de retry, login ou fallback. O registro de uma coluna física existente permanece separado da criação. Essa adição eleva a suíte para 25 cenários.

O teste de ativação também cobre o primeiro upload de um módulo vazio, com `BACKUP exists=false` e IDs em texto. Uma chave realmente divergente continua bloqueada nesse cenário. A inspeção real confirmou o comportamento de backup do módulo vazio; nenhum JAR foi enviado nessa conferência.

## Classes no conector local

`agent-env-bridge.test.js` verifica o schema v2.0.0, o envio exato de `classesEsperadas` e a recusa local de listas inválidas. `upload-jar-client.test.js` cobre `--classes` por vírgulas e por opções repetidas, dry-run, confirmação e rejeições antes do gateway. `gateway-permissions.test.js` atravessa o conector real, o gateway e o dry-run gerenciado: o retorno precisa conter as classes e o tamanho do arquivo recebido. Todos usam arquivos sintéticos e não enviam gravações ao ERP.
