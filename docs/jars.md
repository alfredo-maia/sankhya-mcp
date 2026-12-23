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

## Arquivo no runtime do agente (gateway)

O gateway (`snkia-mcp`) não lê o disco do agente, e transcrever o base64 de um JAR na conversa corrompe o texto. Use o link de uso único:

1. `mge_modulo_preparar_upload_jar` com `codModulo`, `codJar`, `nomeArquivo` e `sha256Esperado` revisado. Retorna `uploadId` e um link que expira em 15 minutos, aceita um único envio e só vale para a sessão MCP e o cliente ativo que o prepararam.
2. No terminal do agente:

   ```bash
   curl -sS --fail-with-body -X PUT --data-binary @"/caminho/modulo.jar" "<link retornado>"
   ```

   No PowerShell, use `curl.exe`. A resposta traz `ok`, `bytes` e `sha256`. Bytes com SHA-256 diferente do revisado são recusados e o link é consumido.
3. `mge_modulo_upload_jar` com `uploadId`, `codModulo`, `codJar`, `sha256Esperado` e `classesEsperadas`, sem `conteudoBase64`. Primeiro sem `confirm` (dry-run); depois `confirm: true` quando a escrita estiver autorizada. Após a chamada com `confirm` o `uploadId` é descartado.

Os bytes ficam só na memória do gateway e somem ao expirar, ao fechar a sessão ou após o `confirm`. O ponte local antiga (`mge_modulo_upload_jar_local`, conector v2.0.0) foi descontinuada junto com a integração legada.

Como alternativa fora do Multica, `scripts/upload-jar-client.js` lê o arquivo e chama o gateway com `SNK_GATEWAY_URL` e `SNK_AGENT_TOKEN` (`--help` para as opções, inclusive `--classes`).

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

## Baixar um JAR do ERP

`mge_modulo_baixar_jar` (`codModulo`, `codJar`) lê o JAR gravado em `TSIJAR` e devolve nome, tamanho, SHA-256 e um link temporário (30 minutos). Baixe pelo terminal com `curl -o modulo.jar "<link>"`; o conteúdo não passa pela conversa.

- Nos modos legados usa o download nativo do Sankhya (`/mge/download.mge`, protocolo `sab://`), conferido no fonte 4.14 e na 4.36b145.
- No modo API Gateway, que não tem sessão JSESSIONID, lê o BLOB em partes por SELECT (`DBMS_LOB.SUBSTR`, 1 MB por chamada). Só Oracle, e o usuário de integração precisa do DbExplorer. Não instala nada no ERP.
- Só entrega o arquivo se o tamanho for igual ao do banco e o CRC de cada entrada do ZIP conferir.
- Limite de 25 MiB.
- Exige acesso à tela Módulo Java quando a trava de permissões está ligada. No modo legado o ERP registra o download no log de LGPD; na leitura por SQL isso não foi confirmado. A tela Consultas do portal registra as duas.

## Descompilar um JAR

`mge_modulo_descompilar_jar` baixa o JAR com as mesmas conferências, descompila com o [JADX](https://github.com/skylot/jadx) e devolve o resumo do módulo, o `sha256` e um link temporário para o ZIP do fonte. Com o `sha256`, `mge_modulo_ler_classe` e `mge_modulo_buscar_codigo` consultam o código sem voltar ao ERP. O passo a passo para agentes está em `mge_guia tema="descompilar"`.

- O JADX roda em outro processo, um por vez no servidor, com 768 MB de memória, 110 s de limite e sem as variáveis de ambiente do MCP. O JAR é lido, nunca executado.
- O resultado fica em pasta temporária do processo daquele cliente: até 5 JARs, por 2 horas sem uso. Se a conexão reiniciar, descompile de novo.
- Exige acesso à tela Módulo Java quando a trava de permissões está ligada, e respeita o bloqueio da tabela TSIJAR. No modo API Gateway, só com Oracle.
- A imagem Docker traz o JADX e um Java só para ele em `/opt/jadx`. O Java 8 do validador do ativador não muda. Fora do Docker, defina `SANKHYA_JADX_JAR` (o `jadx-<versão>-all.jar`) e `SANKHYA_JADX_JAVA` (Java 11 ou mais novo).
- A REA não roda no servidor, porque também depura processos e controla aparelhos. O guia mostra como usá-la localmente.
