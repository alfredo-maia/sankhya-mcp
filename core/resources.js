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

Use mge_modulo_upload_jar para gravar TSIJAR.ARQUIVO via ponte DMEXE no Oracle.
O servidor decodifica os bytes e reconstrói o BLOB em blocos hexadecimais com
DBMS_LOB, numa única chamada/transação. Não usa multipart nem DatasetSP.save.
Nunca envie base64 diretamente no campo ARQUIVO de um saveRecord.

Requer DMEXE já instalada, PLSQL com suporte a CLOB e permissão de execução.
CODMODULO e CODJAR são usados exatamente como informados (inclusão/alteração).
O bloco enviado ao ERP ocupa aproximadamente 2x o tamanho do JAR mais instruções;
confira também limites do proxy/ponte. Não há repetição automática em falhas.
O tamanho do BLOB é validado na transação; o SHA-256 retornado é da entrada,
não uma leitura/checksum do BLOB persistido. Os bytes não são logados nem devolvidos.

Após gravar, o MCP consulta TSIBTA (CODMODULO ou javaCall/CONFIG) e TSIEVP
(javaCall/CONFIG) e chama TelasAdicionais.restartEntity uma vez por entidade
vinculada ao módulo. Sem vínculo, não há reinício. Dry-run não consulta nem
reinicia. Se a DMEXE falhar, não há recarga. O retorno reinicioEntidades lista
os nomes encontrados, reiniciados e as falhas. Falha depois da escrita retorna
isError com gravadoNoBanco=true e naoRepetirGravacao=true: NÃO reenvie o JAR;
use mge_tela_reiniciar_entidade apenas para as entidades pendentes após corrigir
a causa. O reinício usa o serviço nativo, incluindo o tratamento de entidades filhas.

A escrita SQL não dispara listeners Jape, ArquivoModuloListener ou limpeza dos
caches de módulos Java/ações agendadas. O retorno informa
ativacaoRuntimeConfirmada=false quando o ativador gerenciado não está habilitado. Nesse caso, valide a recarga pelo procedimento operacional
do ERP antes de executar ações ou eventos. Reiniciar a entidade não comprova
invalidação do CustomModuleLoader. Testes locais simulam o HTTP; não comprovam
compatibilidade com a ponte de cada cliente.

## Ativação gerenciada (opcional, exige instalação prévia)

O pacote Java erp-activator/ deve ser instalado e registrado no ERP antes de
habilitar a ativação. Na sessão do portal, o ativador vem do cadastro do
cliente (não do module-activation.config.json, que vale só fora do portal).
Os nós não se digitam: mge_modulo_registrar_ativador (REGISTER) lê a topologia
do cluster no ERP e grava os nós no cadastro; depois reconecte o MCP.
Se o upload ou mge_modulo_status_ativador disser que faltam os nós esperados,
o próximo passo é esse REGISTER, não editar arquivo. Social usa cluster;
RM usa nó único. Cada configuração confere a URL exata do ambiente.
Com esse fluxo habilitado, informe classesEsperadas e SHA-256 revisado. O MCP
valida ZIP/CRC, salva backup privado, grava, confere o BLOB e exige confirmação
do classloader real por nó antes de reiniciar as entidades.

O retorno fornece deploymentId. Se o cliente perdeu a resposta antes de receber
o ID, use mge_modulo_listar_deploys e confira a chave/SHA antes de retomar.
Use mge_modulo_status_deploy para ler o registro
local, mge_modulo_ativar_jar para retomar sem reenviar e mge_modulo_reverter_jar
para restaurar explicitamente o anterior. São necessárias classes da versão
anterior para conferir rollback. Não há remoção automática de JAR novo.
Uma chamada de REGISTER pelo balanceador já descobre e grava todos os nós,
mas liga o processador de eventos só no nó que atendeu. Em cluster, cada nó
precisa do próprio REGISTER por acesso direto após instalação ou reinício do
ERP; sem isso o ACTIVATE fica sem a confirmação dos demais nós (retome com
mge_modulo_ativar_jar, sem reenviar o JAR). Fonte/testes locais não são
prova de instalação ou compatibilidade com o ERP de cada cliente.

## Arquivo no Windows ou em outro runtime do cliente

No gateway (snkia-mcp, Multica e demais agentes remotos), use o link de uso único:

1. mge_modulo_preparar_upload_jar com codModulo, codJar, nomeArquivo e
   sha256Esperado revisado completo. Retorna uploadId e um link que expira em
   15 minutos, aceita um único envio e só vale para esta sessão e cliente.
2. No terminal do runtime do agente, envie o arquivo com o comando retornado:
       curl -sS --fail-with-body -X PUT --data-binary @"/caminho/modulo.jar" "<link>"
   (no PowerShell use curl.exe). A resposta traz ok, bytes e sha256. O link
   recusa bytes com SHA-256 diferente do revisado.
3. mge_modulo_upload_jar com uploadId, codModulo, codJar, sha256Esperado e
   classesEsperadas, sem conteudoBase64. Primeiro sem confirm (dry-run); depois
   confirm=true quando a escrita estiver autorizada. Após o confirm o uploadId
   é descartado; para reenviar, prepare outro link.

Nunca reconstrua o base64 do arquivo na conversa: textos longos se corrompem.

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
  ocupa cerca de 33,34 MiB no MCP; no ERP, o bloco DMEXE ocupa aproximadamente
  50 MiB mais instruções. A ponte deve suportar PLSQL CLOB desse tamanho.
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
