// Sem ERP: verifica o guia, os avisos do corpo e a leitura da PK no retorno.
import assert from 'node:assert/strict';
import { extractSaveRecordResult, lintSaveRecordPayload, isSaveRecord, saveRecordGuideText } from '../core/save-record.js';
import { checkCall } from '../core/tool-policy.js';
import { listResources, readResource } from '../core/resources.js';

// Resposta real do fonte 4.14 (SankhyawTest/.../crud/serviceResponse.xml), resumida.
const fixtureXml = `<?xml version="1.0" encoding="ISO-8859-1"?>
<serviceResponse serviceName="CRUDServiceProvider.saveRecord" status="1">
  <responseBody>
    <entities total="1">
      <entity>
        <POPULACAO></POPULACAO>
        <NOMECID>UBERLANDIA TTT</NOMECID>
        <DTALTER>23/08/2011 15:14:26</DTALTER>
        <UF>2</UF>
        <CODCID>1</CODCID>
        <DDD/>
        <UnidadeFederativa_UF>MG</UnidadeFederativa_UF>
        <Regiao_NOMEREG>&lt;SEM REGIAO&gt;</Regiao_NOMEREG>
      </entity>
    </entities>
  </responseBody>
</serviceResponse>`;

const xml = extractSaveRecordResult(fixtureXml, ['CODCID']);
assert.equal(xml.status, '1');
assert.equal(xml.total, 1);
assert.equal(xml.gravado, true);
assert.deepEqual(xml.pks, [{ CODCID: '1' }]);
assert.equal(xml.registros[0].Regiao_NOMEREG, '<SEM REGIAO>');
assert.equal(xml.registros[0].DDD, '');
assert.equal(xml.registros[0].POPULACAO, '');

const json = extractSaveRecordResult({
    serviceName: 'CRUDServiceProvider.saveRecord', status: '1',
    responseBody: { entities: { total: '2', entity: [
        { CODPARC: { $: '4454' }, CODCONTATO: { $: '1' }, EMAIL: {} },
        { CODPARC: { $: '4454' }, CODCONTATO: { $: '2' } }
    ] } }
}, ['CODPARC', 'CODCONTATO']);
assert.equal(json.total, 2);
assert.deepEqual(json.pks, [{ CODPARC: '4454', CODCONTATO: '1' }, { CODPARC: '4454', CODCONTATO: '2' }]);
assert.equal(json.registros[0].EMAIL, '');

const single = extractSaveRecordResult({ status: '1', responseBody: { entities: { total: '1', entity: { CODCID: { $: '7' } } } } });
assert.deepEqual(single.registros, [{ CODCID: '7' }]);

const failed = extractSaveRecordResult({ status: '0', statusMessage: { $: 'erro' } });
assert.equal(failed.gravado, false);
assert.deepEqual(failed.registros, []);

const deleted = extractSaveRecordResult('<serviceResponse status="1"><responseBody><entities total="0" objectWasDeleted="true"/></responseBody></serviceResponse>');
assert.equal(deleted.objectWasDeleted, true);
assert.equal(deleted.gravado, false);

// Avisos do corpo
const goodXml = '<serviceRequest serviceName="CRUDServiceProvider.saveRecord"><requestBody><dataSet rootEntity="Cidade"><entity path=""><fieldset list="*"/></entity><dataRow><localFields><NOMECID><![CDATA[X]]></NOMECID></localFields></dataRow></dataSet><clientEventList/></requestBody></serviceRequest>';
assert.deepEqual(lintSaveRecordPayload(goodXml, 'xml'), []);
const badXml = '<dataSet rootEntity="Contato" crudListener="x.Y"><dataRow><foreignKey><CODPARC>1</CODPARC></foreignKey><key><CODCONTATO>1</CODCONTATO></key></dataRow></dataSet>';
const badXmlAvisos = lintSaveRecordPayload(badXml, 'xml').join('\n');
assert.match(badXmlAvisos, /foreingKey/);
assert.match(badXmlAvisos, /fieldset/);
assert.match(badXmlAvisos, /upsert/);
assert.match(badXmlAvisos, /crudListener/);

const goodJson = { requestBody: { dataSet: { rootEntity: 'DMEXE', entity: { fieldset: { list: 'TIPO' } },
    dataRow: { localFields: { TIPO: { $: 'U' } } } } } };
assert.deepEqual(lintSaveRecordPayload(JSON.stringify(goodJson)), []);
const badJson = { dataSet: { rootEntity: 'Contato', dataRow: [{ foreignKey: { CODPARC: '1' }, localFields: { EMAIL: 'a@b' } }] } };
const badJsonAvisos = lintSaveRecordPayload(JSON.stringify(badJson)).join('\n');
assert.match(badJsonAvisos, /foreingKey/);
assert.match(badJsonAvisos, /localFields\.EMAIL/);
assert.match(badJsonAvisos, /fieldset/);
assert.match(lintSaveRecordPayload('{nao json').join(), /JSON válido/);
assert.ok(isSaveRecord(' CRUDServiceProvider.saveRecord '));
assert.ok(!isSaveRecord('CRUDServiceProvider.loadRecords'));

// Dry-run da tool genérica traz guia e avisos; nada é enviado.
const preview = checkCall('mge_generic_raw_service', { serviceName: 'CRUDServiceProvider.saveRecord', contentType: 'xml', payload: badXml }, true);
const body = JSON.parse(preview.content[0].text);
assert.equal(body.dryRun, true);
assert.equal(body.guia, 'sankhya://guides/save-record');
assert.ok(body.avisos.some(a => /foreingKey/.test(a)));
const otherPreview = JSON.parse(checkCall('mge_generic_raw_service', { serviceName: 'X.y', payload: '{}' }, true).content[0].text);
assert.equal(otherPreview.avisos, undefined);
// Perfil somente leitura continua bloqueando antes de qualquer dry-run.
assert.equal(checkCall('mge_generic_raw_service', { serviceName: 'CRUDServiceProvider.saveRecord', payload: '{}' }, false).isError, true);

// Guia publicado como resource
assert.ok(listResources().resources.some(r => r.uri === 'sankhya://guides/save-record'));
assert.ok(listResources().resources.some(r => r.uri === 'sankhya://guides/upload-jar'));
const text = readResource('sankhya://guides/save-record').contents[0].text;
assert.equal(text, saveRecordGuideText);
for (const termo of [/foreingKey/, /upsert/, /fieldset/, /NEW_KEY/, /autorização de escrita da fase/, /post_salve/]) assert.match(text, termo);

console.log('OK: guia save-record, avisos do corpo, PK extraída de XML/JSON e dry-run sem ERP.');
