import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { saveRecordGuide, saveRecordGuideText } from './save-record.js';
import { construtorTelasGuide, construtorTelasGuideText } from './guia-construtor-telas.js';
import { GUIAS, TEMAS } from './guias.js';

export const uploadGuideUri = 'sankhya://guides/upload-jar';
const guide = {
    uri: uploadGuideUri,
    name: 'upload-jar',
    description: 'Como enviar JAR do Windows/cliente remoto, validar SHA-256 e resolver ENOENT no upload de Módulo Java.',
    mimeType: 'text/markdown'
};
const text = `# Upload de JAR pelo MCP Sankhya

Use mge_modulo_upload_jar para gravar ArquivoModulo.ARQUIVO. O servidor faz
upload multipart e depois DatasetSP.save com referência na mesma sessão. Nunca envie
base64 diretamente no campo ARQUIVO de um saveRecord.

## Arquivo no Windows ou em outro runtime do cliente

No Multica, prefira mge_modulo_upload_jar_local com caminhoArquivoCliente
absoluto no runtime Windows/Linux do agente, codJar, codModulo e sha256Esperado
revisado completo. O conector lê os bytes e transmite sem base64 na conversa.
Omita confirm para dry-run. Não exige clone nem script manual. Se a ferramenta
não estiver na lista, inicie nova execução/conexão MCP após atualizar o cadastro.

Como alternativa para outros clientes, execute o cliente pelo
terminal do agente. Ele lê o arquivo e faz a chamada MCP programaticamente.
Código: https://github.com/alfredo-maia/sankhya-mcp/tree/fix/upload-jar-session
Instale com npm ci nesse repositório e consulte:

    node scripts/upload-jar-client.js --help

Use o Environment SNK_* já configurado para o agente. O script exige hash
revisado completo e faz dry-run sem --confirm. Não exige copiar o JAR para
uma pasta do servidor. Não imprima base64 ou credenciais no terminal.

Alternativa para clientes capazes de enviar os argumentos programaticamente:

1. Leia os bytes com o terminal/ferramenta local do cliente e converta para
   base64 puro. O MCP remoto não consegue ler o disco do cliente.
2. Envie conteudoBase64 (o conteúdo real, não um comando ou nome de variável),
   nomeArquivo terminado em .jar, codJar e codModulo. Omita caminhoArquivoLocal.
3. Informe preferencialmente sha256Esperado com o hash revisado completo
   (64 caracteres hexadecimais). Não invente bytes nem complete hashes abreviados.
4. Omita confirm para dry-run. Confira nomeArquivo, bytes e sha256 no retorno.
5. Use confirm=true somente quando a escrita estiver autorizada.

Limite do base64: 25 MiB decodificados (26.214.400 bytes). O gateway aceita
JSON de até 36 MiB e o stdio do servidor suporta mensagens de até 40 MiB,
para acomodar a expansão do base64 e os metadados.
Se o arquivo exceder o limite ou não
houver ferramenta local para ler seus bytes, informe a limitação; não afirme
que o upload foi concluído.

Exemplo PowerShell para preparar os valores no cliente:

    $jarPath = 'C:\\caminho\\modulo.jar'
    $jarBase64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($jarPath))
    $jarSha256 = (Get-FileHash -LiteralPath $jarPath -Algorithm SHA256).Hash.ToLowerInvariant()

## Arquivo já presente no servidor MCP

Use caminhoArquivoLocal com o caminho real no disco do servidor e omita
conteudoBase64. Um caminho Windows, WSL ou cadastrado no projeto não implica
que o arquivo exista no servidor. ENOENT significa que o caminho não foi
encontrado ali. Não tente variações de caminhos: use o envio por base64 quando
o arquivo estiver no cliente, ou uma transferência disponível e autorizada.

Este recurso contém instruções; sua leitura não transfere arquivos nem grava
no ERP. A disponibilidade de resources não garante sua leitura pelo cliente.

## Alertas e correção

A ferramenta retorna isError com ALERTA_UPLOAD_JAR e orientação para corrigir:
- Tamanho: confira os bytes originais; acima de 25 MiB, use transferência
  autorizada para o servidor e caminhoArquivoLocal. Não trunque/reempacote o
  artefato revisado para contornar o limite.
- Base64 inválido: gere novamente dos bytes originais, sem prefixo data:,
  quebras de linha, comandos ou nomes de variáveis no parâmetro.
- SHA-256: compare os 64 caracteres com o hash aprovado; divergência exige
  interrupção e revisão, não troca silenciosa do hash esperado.
- ENOENT: arquivo ausente no disco do servidor; use base64 para arquivo do cliente.
- HTTP 413: identifique o componente que recusou (proxy, gateway ou Sankhya)
  e encaminhe ao administrador para adequar o limite. O base64 de 25 MiB
  ocupa cerca de 33,34 MiB, além dos metadados JSON.
- HTTP 401/403: confira sessão e Environment do cliente/ambiente; não envie senha
  nos argumentos da ferramenta.
- Timeout/falha durante envio ou saveRecord: confira o estado real no ERP antes
  de repetir. Falha de resposta não prova que a gravação deixou de ocorrer.

Se a conexão encerrar por limite no próprio cliente MCP, o servidor pode não
receber a chamada: configure o transporte do cliente para ao menos 40 MiB ou
use transferência autorizada para o servidor. Se o schema/guia estiver antigo,
reconecte o MCP. O alerta é retornado pela ferramenta/HTTP, sem envio externo.
`;

const guides = new Map([
    [guide.uri, { meta: guide, text }],
    [saveRecordGuide.uri, { meta: saveRecordGuide, text: saveRecordGuideText }],
    [construtorTelasGuide.uri, { meta: construtorTelasGuide, text: construtorTelasGuideText }],
    ...TEMAS.map(t => [`sankhya://guides/construtor-telas/${t}`, {
        meta: { uri: `sankhya://guides/construtor-telas/${t}`, name: `construtor-telas-${t}`, description: GUIAS[t].split('\n')[0].replace(/^# /, '') + ' (também pela ferramenta mge_guia).', mimeType: 'text/markdown' },
        text: GUIAS[t]
    }])
]);

export function listResources() {
    return { resources: [...guides.values()].map(g => g.meta) };
}

export function readResource(uri) {
    const found = guides.get(uri);
    if (!found) throw new McpError(ErrorCode.InvalidParams, `Recurso desconhecido: ${uri}`);
    return { contents: [{ uri, mimeType: found.meta.mimeType, text: found.text }] };
}
