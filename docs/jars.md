# Upload e ativação de JARs

[Início](../README.md) · [Operação](operations.md) · [Ativador Java](../erp-activator/README.md)

Para pedir o upload ao agente, comece pelo [exemplo de uso](usage.md#subir-um-jar-de-negócio). Os argumentos e limites estão abaixo. Para instalar o próprio ativador, use o [passo a passo de instalação](../erp-activator/README.md).

## Escolher o fluxo

| Fluxo | Pré-requisitos | Confirmação disponível |
|---|---|---|
| Upload pela DMEXE | Ponte existente, permissão e arquivo revisado. | Gravação e tamanho; reinício das entidades vinculadas. Não comprova recarga do módulo Java. |
| Upload gerenciado | Os anteriores, validador Java local e ativador instalado/registrado no ERP. | Backup, checksum do BLOB e confirmação das classes nos nós esperados. |

O ativador não é instalado pelo upload. Confira os [limites atuais de configuração](configuration.md#seleção-por-perfil-e-url) antes de habilitá-lo em um perfil de agente.

## Origem do arquivo

`mge_modulo_upload_jar` aceita exatamente uma origem:

| Parâmetro | Onde o arquivo é lido |
|---|---|
| `caminhoArquivoLocal` | Disco do servidor MCP. |
| `conteudoBase64` + `nomeArquivo` | Bytes enviados pelo cliente. |

Um caminho no Windows do agente não passa a existir no servidor Linux. Após `ENOENT`, confira a origem; não tente variações de diretório sem evidência de que o arquivo está ali.

Informe os IDs reais `codModulo` e `codJar`. O fluxo DMEXE usa esses valores na inclusão/atualização e não escolhe outro CODJAR silenciosamente.

Exemplo de **dry-run** com arquivo já existente no servidor:

```json
{
  "caminhoArquivoLocal": "/caminho/real/modulo.jar",
  "codJar": 1,
  "codModulo": 42,
  "sha256Esperado": "SUBSTITUIR_PELO_SHA256_REVISADO_DE_64_HEX"
}
```

Os IDs e o hash são ilustrativos. Não existe `confirm: true` nesse exemplo. O hash é conferido contra os bytes; divergência bloqueia inclusive o dry-run.

## Arquivo no runtime do agente

O conector local v2.0.0 publica `mge_modulo_upload_jar_local`. Ele lê o arquivo no runtime do agente e transmite os bytes, sem base64 na conversa.

```json
{
  "caminhoArquivoCliente": "C:\\projeto\\build\\libs\\modulo.jar",
  "codJar": 1,
  "codModulo": 42,
  "sha256Esperado": "SUBSTITUIR_PELO_SHA256_REVISADO_DE_64_HEX",
  "classesEsperadas": ["br.exemplo.Botao", "br.exemplo.Evento"]
}
```

Como alternativa, o cliente programático lê o arquivo no computador do agente:

```bash
node scripts/upload-jar-client.js --help
node scripts/upload-jar-client.js --file /caminho/modulo.jar --profile PERFIL_APROVADO --cod-jar 1 --cod-modulo 42 --sha256 SHA256_REVISADO_COMPLETO --classes br.exemplo.Botao,br.exemplo.Evento
```

O perfil precisa existir no cadastro. As variáveis `SNK_*` correspondentes precisam estar disponíveis no processo. Sem `--confirm`, o script faz dry-run; `--confirm` só pode ser usado para a escrita autorizada no ambiente correto.

Ambos encaminham `classesEsperadas` ao servidor. O script aceita `--classes` com nomes separados por vírgulas ou com a opção repetida. Informe de 1 a 30 classes completas, revisadas e presentes no JAR; o ativador gerenciado exige essa informação. A omissão permanece compatível com perfis sem ativação gerenciada.

Confira a descrição **Conector local v2.0.0** e o parâmetro `classesEsperadas` no schema da ferramenta. No Multica, o código pode estar embutido como `node -e` no `mcp_config` do agente: atualizar o repositório ou reiniciar somente o servidor MCP não modifica essa cópia. É preciso atualizar o cadastro e reconectar o MCP para renegociar as ferramentas. Uma sessão já iniciada pode conservar o schema anterior. Não copie base64 manualmente para resolver essa defasagem.

Use o script da revisão que inclui `--classes` (branch de entrega `fix/gateway-write-cache` enquanto o PR #19 estiver em revisão). A branch histórica `fix/upload-jar-session` não contém essa integração.

## Fluxo gerenciado

Além do arquivo e dos IDs, exige SHA-256 revisado e `classesEsperadas`, por exemplo:

```json
{
  "caminhoArquivoLocal": "/caminho/real/modulo.jar",
  "codJar": 1,
  "codModulo": 42,
  "sha256Esperado": "SUBSTITUIR_PELO_SHA256_REVISADO_DE_64_HEX",
  "classesEsperadas": ["br.exemplo.TravaItem"]
}
```

O conector valida ZIP/CRC e a presença das classes antes da escrita, preserva o JAR anterior em armazenamento privado, grava, confere o BLOB e solicita a ativação nos nós esperados. As entidades vinculadas por botões/eventos são reiniciadas após essa confirmação.

O retorno fornece `deploymentId`. Consulte [recuperação](operations.md) se a resposta indicar pendência ou se o cliente perder a conexão. Não repita o upload para resolver uma falha de cache.

## Limites de tamanho

| Camada | Limite/comportamento |
|---|---|
| Base64 recebido pela ferramenta | Até 25 MiB decodificados: 26.214.400 bytes. |
| Ponte local e script | Até 25 MiB. |
| Fluxo gerenciado | Até 25 MiB, incluindo o backup lido pelo componente. |
| JSON do gateway | 36 MiB. |
| Mensagem stdio do servidor/gateway | 40 MiB. O cliente também precisa acomodar a mensagem. |
| Bloco DMEXE enviado ao ERP | Aproximadamente 2× os bytes do JAR, mais as instruções. |

O base64 de um JAR de 25 MiB ocupa cerca de 33,34 MiB. O bloco hexadecimal no ERP ocupa cerca de 50 MiB, mais instruções. O proxy e o campo PLSQL da ponte precisam suportar o payload correspondente.

No fluxo sem ativador, a origem por caminho local não aplica o mesmo limite de base64; isso não garante que arquivos maiores sejam aceitos pela ponte, pelo proxy ou pela memória disponível. Não trunque nem reempacote o artefato revisado para contornar limites.

## O que o resultado não comprova

Sem ativação gerenciada, `sha256` é o hash dos bytes de entrada, não uma leitura do BLOB persistido. O tamanho é conferido na transação, mas o retorno mantém `ativacaoRuntimeConfirmada=false`.

Mesmo no fluxo gerenciado, verificar a origem de classes selecionadas não executa nem aprova o comportamento de negócio. Objetos já em execução não são substituídos.

Configure o [banco por ambiente](configuration.md#banco-de-dados-por-ambiente) antes de usar a DMEXE. Oracle usa BLOB; SQL Server usa `varbinary(max)`. Ativação gerenciada no SQL Server requer o ativador 1.1.1; esse caminho ainda precisa de homologação em banco real.
