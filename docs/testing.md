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

Com Java disponível e o JAR versionado presente, em um shell POSIX:

```bash
for test_file in tests/*.test.js; do
  node "$test_file" || exit 1
done

TEST_ACTIVATION_TARGET=RM node tests/module-activation.test.js
TEST_ACTIVATION_DB=sqlserver node tests/module-activation.test.js
TEST_ACTIVATION_DB=sqlserver TEST_ACTIVATION_TARGET=RM node tests/module-activation.test.js
```

Não há um script `npm test` configurado atualmente. A suíte completa conferida em 18/11/2026 teve 24 cenários Node: 21 arquivos de teste, cenário adicional RM e ativação SQL Server simulada com e sem cluster. Todas passaram com ERP simulado.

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
