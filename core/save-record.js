// CRUDServiceProvider.saveRecord: guia de corpo/retorno, verificação do corpo
// antes de enviar e leitura dos registros devolvidos (inclusive a PK).
//
// Fontes (Sankhya 4.14, /home/hermes/fonte-snk/fonte_original_4.14):
//   MGE-Modelcore/src/br/com/sankhya/modelcore/facades/CRUDServiceProviderBean.java (saveRecord, getConvertedFields)
//   MGE-Modelcore/src/br/com/sankhya/modelcore/util/CRUDUtils.java (buildDataSetFromXml, criaRetornoLoadRecord)
//   testes/SankhyawTest/test/br/com/sankhya/testing/crud/serviceResponse.xml (resposta real capturada)
//   MGE-Modelcore/src/br/com/sankhya/modelcore/util/DatasetUtils.java (DatasetSP.save)
// Documentação oficial: https://developer.sankhya.com.br/reference/post_salve (DatasetSP.save)

export const saveRecordGuideUri = 'sankhya://guides/save-record';

export const saveRecordGuide = {
    uri: saveRecordGuideUri,
    name: 'save-record',
    description: 'Corpo de CRUDServiceProvider.saveRecord (XML/JSON), inclusão x alteração, e como ler a PK gravada no retorno.',
    mimeType: 'text/markdown'
};

export const saveRecordGuideText = `# CRUDServiceProvider.saveRecord: corpo e PK devolvida

Base: código-fonte do Sankhya 4.14 (CRUDServiceProviderBean.saveRecord,
CRUDUtils.buildDataSetFromXml e criaRetornoLoadRecord), resposta real em
SankhyawTest/.../serviceResponse.xml e a doc oficial de DatasetSP.save
(https://developer.sankhya.com.br/reference/post_salve).

## Regra de escrita

saveRecord grava no ERP. Primeiro faça dry-run (sem confirm). Use confirm=true
somente com autorização de escrita da fase e no ambiente autorizado. Em
produção, sem essa autorização, use apenas leitura: confira o resultado com
mge_crud_load_records ou mge_dbexplorer_query. Não capture o formato salvando
registro de teste em produção. Na tela, a captura também é uma gravação.

## Corpo (XML, módulo mge)

    <serviceRequest serviceName="CRUDServiceProvider.saveRecord">
      <requestBody>
        <dataSet rootEntity="Cidade" includePresentationFields="N">
          <entity path=""><fieldset list="CODCID,NOMECID,UF"/></entity>
          <dataRow>
            <localFields>
              <NOMECID><![CDATA[UBERLANDIA]]></NOMECID>
              <UF><![CDATA[2]]></UF>
            </localFields>
            <!-- só em alteração: PK COMPLETA -->
            <key><CODCID><![CDATA[1]]></CODCID></key>
          </dataRow>
        </dataSet>
        <clientEventList/>
      </requestBody>
    </serviceRequest>

O que o servidor lê de cada parte:
- dataSet@rootEntity: nome da INSTÂNCIA (ex.: Parceiro, Cidade, AD_TABELA), não da tabela.
- entity + fieldset: OBRIGATÓRIO. Sem nenhum <entity>, o DAO raiz não é montado
  e a chamada falha antes de gravar. fieldset list="*" devolve todos os campos.
  A PK da entidade raiz entra no retorno mesmo que não esteja na lista.
- dataRow: um ou vários. Todos rodam na mesma transação: erro em um desfaz todos.
  Sem dataRow: erro CORE_E02259.
- localFields: campos a gravar. O nome do elemento é o nome do campo no
  dicionário (maiúsculas). O valor é texto convertido pelo tipo do campo.
- key: campos da PK. Ver "Inclusão x alteração".
- foreingKey (grafia do Sankhya, com "ing"): FK para o pai. <foreignKey> é
  IGNORADO pelo saveRecord. A grafia foreignKey vale só para DatasetSP.save.
- oldKey: PK antiga quando a própria PK muda.
- referenceFields path="X": grava campos da entidade ligada pelo caminho X.
- txProperties/prop name value: propriedades da sessão Jape (avançado).
- Não use dataSet@crudListener: carrega uma classe Java pelo nome.

Valores:
- Datas no formato dd/MM/yyyy ou dd/MM/yyyy HH:mm:ss (como o ERP devolve).
- Campos com encodedTransport precisam ir em base64. O servidor decodifica.
- BLOB: nunca envie bytes ou base64 inline no campo. No CRUD nativo, usa-se
  upload de sessão e "$file.session.key{CHAVE}". Para JAR, use a ferramenta
  mge_modulo_upload_jar: grava via DMEXE, sem CRUD nativo de ArquivoModulo
  (ver sankhya://guides/upload-jar).

## Corpo (JSON, outputType=json)

    {"serviceName":"CRUDServiceProvider.saveRecord","requestBody":{"dataSet":{
      "rootEntity":"Cidade","includePresentationFields":"N",
      "entity":{"fieldset":{"list":"CODCID,NOMECID,UF"}},
      "dataRow":{
        "localFields":{"NOMECID":{"$":"UBERLANDIA"},"UF":{"$":"2"}},
        "key":{"CODCID":{"$":"1"}}
      }}}}

Atributos viram propriedades com texto simples. O conteúdo de um elemento vai
em {"$": "valor"}. É o formato usado por mge_dmexe e pela resposta de login.
Para vários registros, "dataRow" é um array. A conversão JSON->XML fica no
framework do servidor, fora do fonte 4.14. Prefira XML quando houver dúvida.

## Inclusão x alteração

- Sem <key>: INCLUSÃO. A PK é gerada pelo ERP (numeração/listener) ou vem de localFields.
- Com <key> COMPLETA: o servidor procura o registro pela PK.
  - Existe: ALTERAÇÃO dos campos de localFields.
  - Não existe: INCLUSÃO com essa PK (upsert). Uma PK digitada errada cria
    um registro novo em vez de dar erro. Confirme a PK por leitura antes.
- PK composta: envie todos os campos em <key>. O pai pode ir em foreingKey.

## Retorno e PK gravada

XML (ignoreMetadata=true: um elemento por campo, nome = nome do campo):

    <serviceResponse serviceName="CRUDServiceProvider.saveRecord" status="1">
      <responseBody>
        <entities total="1">
          <entity>
            <CODCID>1</CODCID>
            <NOMECID>UBERLANDIA TTT</NOMECID>
            <DTALTER>23/08/2011 15:14:26</DTALTER>
            <UnidadeFederativa_UF>MG</UnidadeFederativa_UF>
          </entity>
        </entities>
      </responseBody>
    </serviceResponse>

JSON: responseBody.entities.total e responseBody.entities.entity, com
{"CAMPO":{"$":"valor"}}. entity vira array quando total > 1.

Como obter a PK:
1. status deve ser "1". Outro valor: nada foi gravado (a transação é desfeita).
2. Cada <entity> corresponde a um dataRow, na ordem enviada.
3. Os campos SEM prefixo pertencem à entidade raiz. A PK raiz sempre está entre eles.
   Campos "Caminho_CAMPO" (ex.: UnidadeFederativa_UF) são de entidades
   ligadas (includePresentationFields="S"). Não são a PK.
4. O valor devolvido é o que ficou gravado. Se um listener trocou a chave
   (propriedade <Entidade>.NEW_KEY), o retorno já traz a chave nova. Use o
   retorno, não a key enviada.
5. Campos BLOB voltam vazios. Usuario.INTERNO volta vazio.
6. entities objectWasDeleted="true" e sem entity: um gatilho excluiu o registro.
7. Para saber quais campos formam a PK, consulte em leitura:
   SELECT C.COLUMN_NAME FROM USER_CONSTRAINTS K
   JOIN USER_CONS_COLUMNS C ON C.CONSTRAINT_NAME = K.CONSTRAINT_NAME
   WHERE K.CONSTRAINT_TYPE = 'P' AND K.TABLE_NAME = 'TSICID' ORDER BY C.POSITION

mge_generic_raw_service devolve "registrosGravados" já extraído quando o
serviço é CRUDServiceProvider.saveRecord. A resposta bruta continua em "resposta".

## DatasetSP.save (doc oficial), para comparação

Corpo: entityName, standAlone=false, fields[], records[{pk?, foreignKey?, values{"índice":"valor"}}].
Sem pk: inclusão. Com pk: alteração. O retorno responseBody.result é um array
de linhas, na ordem de fields. Só voltam os campos listados em fields: para
receber a PK gerada, inclua o campo da PK em fields (a doc usa CODPARC na
posição 0 e lê result[0][0]).
`;

// ───────────── verificação do corpo (avisos, sem bloquear) ─────────────

function asObject(payload) {
    if (payload && typeof payload === 'object') return payload;
    try { return JSON.parse(payload); } catch { return null; }
}

function lintXml(xml) {
    const avisos = [];
    const ds = xml.match(/<dataSet\b([^>]*)>/i);
    if (!ds) return ['Corpo sem <dataSet>: saveRecord lê requestBody/dataSet.'];
    if (!/\brootEntity\s*=\s*["'][^"']+["']/.test(ds[1])) avisos.push('dataSet sem rootEntity (nome da instância).');
    if (/\bcrudListener\s*=/.test(ds[1])) avisos.push('dataSet@crudListener carrega uma classe Java pelo nome; remova.');
    if (!/<entity\b/i.test(xml)) avisos.push('Falta <entity path=""><fieldset list="..."/></entity>: sem ele a chamada falha antes de gravar e não há retorno da PK.');
    if (!/<dataRow\b/i.test(xml)) avisos.push('Falta <dataRow> (erro CORE_E02259).');
    if (/<foreignKey\b/i.test(xml)) avisos.push('<foreignKey> é ignorado pelo saveRecord; a grafia lida é <foreingKey>.');
    if (/<key\b/i.test(xml)) avisos.push('Há <key>: se a PK não existir, o saveRecord INSERE com essa PK (upsert). Confirme a PK por leitura antes.');
    return avisos;
}

function lintJson(obj) {
    const body = obj.requestBody !== undefined ? obj.requestBody : obj;
    const ds = body?.dataSet;
    if (!ds || typeof ds !== 'object') return ['Corpo sem requestBody.dataSet.'];
    const avisos = [];
    if (!ds.rootEntity) avisos.push('dataSet sem rootEntity (nome da instância).');
    if (ds.crudListener) avisos.push('dataSet.crudListener carrega uma classe Java pelo nome; remova.');
    if (!ds.entity) avisos.push('Falta dataSet.entity.fieldset.list: sem ele a chamada falha antes de gravar e não há retorno da PK.');
    const rows = ds.dataRow === undefined ? [] : [].concat(ds.dataRow);
    if (!rows.length) avisos.push('Falta dataSet.dataRow (erro CORE_E02259).');
    if (rows.some(r => r && r.foreignKey)) avisos.push('dataRow.foreignKey é ignorado pelo saveRecord; a grafia lida é foreingKey.');
    if (rows.some(r => r && r.key)) avisos.push('Há dataRow.key: se a PK não existir, o saveRecord INSERE com essa PK (upsert). Confirme a PK por leitura antes.');
    const plain = rows.flatMap(r => ['localFields', 'key', 'foreingKey']
        .flatMap(part => Object.entries(r?.[part] || {}).filter(([, v]) => typeof v !== 'object').map(([k]) => `${part}.${k}`)));
    if (plain.length) avisos.push(`Valores sem {"$": ...}: ${plain.join(', ')}. Use {"CAMPO":{"$":"valor"}}, como mge_dmexe.`);
    return avisos;
}

export function isSaveRecord(serviceName) {
    return /^CRUDServiceProvider\.saveRecord$/i.test(String(serviceName || '').trim());
}

// Avisos sobre o corpo de um saveRecord. Nunca lança; corpo ilegível vira aviso.
export function lintSaveRecordPayload(payload, contentType = 'json') {
    if (String(contentType).toLowerCase() === 'xml') {
        return typeof payload === 'string' ? lintXml(payload) : ['payload XML deve ser texto.'];
    }
    const obj = asObject(payload);
    return obj ? lintJson(obj) : ['payload não é JSON válido.'];
}

// ───────────── leitura do retorno ─────────────

const XML_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decodeXml(text) {
    const cdata = text.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
    if (cdata) return cdata[1];
    return text.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
        if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        return XML_ENTITIES[e.toLowerCase()];
    });
}

function rowsFromXml(xml) {
    const status = xml.match(/<serviceResponse\b[^>]*\bstatus\s*=\s*["']([^"']*)["']/i)?.[1] ?? null;
    const ents = xml.match(/<entities\b([^>]*?)(?:\/>|>([\s\S]*?)<\/entities>)/i);
    if (!ents) return { status, total: 0, registros: [], objectWasDeleted: false };
    const attrs = ents[1] || '';
    const registros = [];
    for (const m of (ents[2] || '').matchAll(/<entity\b[^>]*>([\s\S]*?)<\/entity>/gi)) {
        const row = {};
        for (const f of m[1].matchAll(/<([A-Za-z_][\w.-]*)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
            if (f[1] === 'metadata') continue;
            row[f[1]] = f[2] === undefined ? '' : decodeXml(f[2]);
        }
        registros.push(row);
    }
    const total = Number(attrs.match(/\btotal\s*=\s*["'](\d+)["']/)?.[1] ?? registros.length);
    return { status, total, registros, objectWasDeleted: /objectWasDeleted\s*=\s*["']true["']/i.test(attrs) };
}

function jsonValue(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') return v.$ === undefined ? '' : String(v.$);
    return String(v);
}

function rowsFromJson(data) {
    const status = data?.status === undefined ? null : String(data.status);
    const ents = data?.responseBody?.entities;
    if (!ents) return { status, total: 0, registros: [], objectWasDeleted: false };
    const list = ents.entity === undefined ? [] : [].concat(ents.entity);
    const registros = list.map(e => Object.fromEntries(Object.entries(e || {})
        .filter(([k]) => k !== 'metadata').map(([k, v]) => [k, jsonValue(v)])));
    const total = Number(jsonValue(ents.total) || registros.length);
    return { status, total, registros, objectWasDeleted: jsonValue(ents.objectWasDeleted) === 'true' };
}

// Registros devolvidos pelo saveRecord (XML em texto ou JSON já decodificado).
// Campos com "_" no nome podem ser de entidades ligadas (Caminho_CAMPO).
// pkFields opcional: devolve também { pk } por registro.
export function extractSaveRecordResult(data, pkFields = null) {
    const parsed = typeof data === 'string' ? rowsFromXml(data) : rowsFromJson(data);
    if (pkFields && pkFields.length) {
        parsed.pks = parsed.registros.map(r => Object.fromEntries(pkFields.map(f => [f, r[f] ?? null])));
    }
    parsed.gravado = parsed.status === '1' && parsed.registros.length > 0;
    return parsed;
}
