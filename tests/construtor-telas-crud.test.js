// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const dir = mkdtempSync(path.join(tmpdir(), 'construtor-crud-test-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });

const { default: crud } = await import('../tools/construtor-telas-crud.js');
const { default: dd, buildCreateUserTableXml } = await import('../tools/dicionario-dados.js');
const { default: guias } = await import('../tools/guias.js');
const { GUIAS, TEMAS, SERVER_INSTRUCTIONS, dicaPara } = await import('../core/guias.js');
const { READ_TOOLS } = await import('../core/tool-policy.js');
const tool = (n) => [...crud, ...dd, ...guias].find(t => t.definition.name === n);

const { default: axios } = await import('axios');
const original = axios.post;
let sent = 0;
axios.post = async () => { sent++; throw new Error('chamada HTTP inesperada'); };
const dry = async (name, args) => {
    const r = await tool(name).handler(args);
    assert.ok(!r.isError, `${name}: ${r.content[0].text}`);
    const j = JSON.parse(r.content[0].text);
    assert.equal(j.dryRun, true, name);
    return j.wouldSend;
};
const DD = 'br.com.sankhya.core.cfg.DicionarioDados';
const DS = (root, inner) => `<dataSet rootEntity="${root}" resourceID="${DD}" includePresentationFields="S"><entity path=""><fieldset list="*"/></entity><dataRow>${inner}</dataRow></dataSet>`;

// ---------- opções (TDDOPC) ----------
assert.equal((await dry('mge_tela_salvar_opcao', { nuCampo: 123, valor: 'A', descricao: 'Ativo' })).requestBody,
    DS('OpcaoCampo', '<localFields><VALOR><![CDATA[A]]></VALOR><OPCAO><![CDATA[Ativo]]></OPCAO><PADRAO><![CDATA[N]]></PADRAO></localFields><foreingKey><NUCAMPO><![CDATA[123]]></NUCAMPO></foreingKey>'));
assert.equal((await dry('mge_tela_salvar_opcao', { nuCampo: 123, valor: 'A', descricao: 'Ativa', alterar: true })).requestBody,
    DS('OpcaoCampo', '<localFields><OPCAO><![CDATA[Ativa]]></OPCAO></localFields><key><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[A]]></VALOR></key>'));
const troca = (await dry('mge_tela_salvar_opcao', { nuCampo: 123, valor: 'B', descricao: 'Ativo', valorAnterior: 'A' })).requestBody;
assert.ok(troca.includes('<key><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[B]]></VALOR></key><oldKey><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[A]]></VALOR></oldKey>'), troca);
assert.equal((await tool('mge_tela_salvar_opcao').handler({ nuCampo: 1, valor: 'X'.repeat(16), descricao: 'x' })).isError, true);
assert.equal((await dry('mge_tela_remover_opcao', { nuCampo: 123, valor: 'A' })).requestBody,
    '<entity rootEntity="OpcaoCampo" resourceID="br.com.sankhya.core.cfg.DicionarioDados"><id><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[A]]></VALOR></id></entity>');

// ---------- propriedades (TDDPCO) ----------
assert.match((await dry('mge_tela_remover_propriedade_campo', { nuCampo: 10, nome: 'UIType' })).requestBody, /rootEntity="AtributoCampo".*<NOME><!\[CDATA\[UIType\]\]><\/NOME>/);
assert.equal((await tool('mge_tela_remover_propriedade_campo').handler({ nuCampo: 10, nome: 'nullable' })).isError, true);

// ---------- ligações (TDDLIG) ----------
const lig = (await dry('mge_tela_editar_ligacao', { nuInstanciaOrigem: 500, nuInstanciaDestino: 2, expressao: '@ref-param[show-on-ui=true]', excluir: true, tipo: 'L' })).requestBody;
assert.equal(lig, DS('Ligacao', '<localFields><EXPRESSAO><![CDATA[@ref-param[show-on-ui=true]]]></EXPRESSAO><TIPLIGACAO><![CDATA[L]]></TIPLIGACAO><EXCLUIR><![CDATA[S]]></EXCLUIR></localFields><key><NUINSTORIG><![CDATA[500]]></NUINSTORIG><NUINSTDEST><![CDATA[2]]></NUINSTDEST></key>'));
assert.equal((await tool('mge_tela_editar_ligacao').handler({ nuInstanciaOrigem: 500, nuInstanciaDestino: 2 })).isError, true);
assert.match((await dry('mge_tela_remover_ligacao', { nuInstanciaOrigem: 500, nuInstanciaDestino: 2 })).requestBody, /rootEntity="Ligacao"/);

// ---------- tela (TDDINS) ----------
assert.equal((await dry('mge_tela_editar_tela', { nuInstancia: 500, categoria: 'PIX' })).requestBody,
    DS('Instancia', '<localFields><CATEGORIA><![CDATA[PIX]]></CATEGORIA></localFields><key><NUINSTANCIA><![CDATA[500]]></NUINSTANCIA></key>'));

// ---------- ordem, procedures, menu: JSON igual ao cliente HTML5 ----------
assert.deepEqual((await dry('mge_tela_ordenar_registros', { entidade: 'Campo', chaves: [{ NUCAMPO: 12 }, { NUCAMPO: 10 }], entidadeReiniciar: 'AD_X' })).requestBody,
    { entity: { name: 'Campo', startIndex: '1', column: 'ORDEM', entityToRestart: 'AD_X', pk: [{ NUCAMPO: { $: '12' } }, { NUCAMPO: { $: '10' } }] } });
assert.equal((await tool('mge_tela_ordenar_registros').handler({ entidade: 'OpcaoCampo', chaves: [{ NUCAMPO: 1 }] })).isError, true);
assert.deepEqual((await dry('mge_tela_criar_procedure_padrao', { idBtnAcao: 7 })).requestBody, { dbCall: { IDBTNACAO: 7, interfaceName: 'br.com.sankhya.modelcore.actionbutton.ActionButtonsCtx' } });
assert.equal((await tool('mge_tela_criar_procedure_padrao').handler({})).isError, true);
assert.deepEqual((await dry('mge_menu_renomear_item', { nuControle: 9, descricao: 'PIX' })).requestBody, { item: { nuControle: 9, descricao: 'PIX' } });

// ---------- createUserTable: detalhe e hierárquica ----------
assert.match(buildCreateUserTableXml({ nomeTabela: 'ITEM', descricao: 'Itens', entidadePai: 500 }), /<table name="ITEM" description="Itens" parentEntity="500">/);
assert.match(buildCreateUserTableXml({ nomeTabela: 'PLANO', descricao: 'P', hierarquia: { mascara: '##.##' } }), /mask="##\.##" presField="DESCRICAO".*<attribute name="mascaraHierarquia" value="MASC_PLANO"\/>/);
assert.throws(() => buildCreateUserTableXml({ nomeTabela: 'P', descricao: 'P', hierarquia: { mascara: '##' }, camposPk: [{ id: 'A', descricao: 'a', tipo: 'S' }], semAutoNumeracao: true }));
// ---------- trava de DDL de tabela/coluna ----------
const { ddlDeTabela, recusaDdl } = await import('../core/ddl-guard.js');
const tipos = (sql) => ddlDeTabela(sql).map(a => a.tipo + ':' + a.tabela);
assert.deepEqual(tipos("BEGIN EXECUTE IMMEDIATE 'CREATE TABLE AD_TGSPIX (NUPIX NUMBER)'; END;"), ['create:AD_TGSPIX']);
assert.deepEqual(tipos('create table "AD_X" (a number)'), ['create:AD_X']);
assert.deepEqual(tipos('ALTER TABLE AD_X ADD (OBS CLOB)'), ['addColumn:AD_X']);
assert.deepEqual(tipos('ALTER TABLE TGFCAB MODIFY AD_X VARCHAR2(10)'), ['modifyColumn:TGFCAB']);
assert.deepEqual(tipos('ALTER TABLE AD_X DROP COLUMN OBS'), ['dropColumn:AD_X']);
assert.deepEqual(tipos('DROP TABLE AD_X'), ['dropTable:AD_X']);
for (const ok of ['ALTER TABLE AD_X ADD CONSTRAINT FK_X FOREIGN KEY (A) REFERENCES TGFPAR (CODPARC)', 'CREATE OR REPLACE PROCEDURE STP_X AS BEGIN NULL; END;',
    'CREATE OR REPLACE TRIGGER TRG_X BEFORE INSERT ON AD_X FOR EACH ROW BEGIN NULL; END;', 'CREATE INDEX IX_X ON AD_X (A)', 'UPDATE TSILIB SET X = 1',
    "-- CREATE TABLE AD_COMENTADO (A NUMBER)\nCREATE OR REPLACE VIEW VW_X AS SELECT 1 A FROM DUAL", 'ALTER TABLE AD_X DISABLE CONSTRAINT FK_X'])
    assert.deepEqual(ddlDeTabela(ok), [], ok);
assert.match(recusaDdl('CREATE TABLE AD_X (A NUMBER)'), /mge_tela_criar_tabela/);
assert.equal(recusaDdl('CREATE TABLE AD_X (A NUMBER)', { ddlForaDoDicionario: 'tabela técnica de staging da carga noturna, nunca vira entidade' }), null);
assert.notEqual(recusaDdl('CREATE TABLE AD_X (A NUMBER)', { ddlForaDoDicionario: 'curta' }), null);
const { default: dmexeTools } = await import('../tools/nfe-dmexe.js');
const dmexe = dmexeTools.find(t => t.definition.name === 'mge_dmexe');
const rec = await dmexe.handler({ plsql: "BEGIN EXECUTE IMMEDIATE 'CREATE TABLE AD_TGSPIX (A NUMBER)'; END;", confirm: true });
assert.equal(rec.isError, true);
assert.match(rec.content[0].text, /RECUSADO.*mge_tela_criar_tabela/);
assert.equal(JSON.parse((await dmexe.handler({ plsql: 'CREATE OR REPLACE PROCEDURE STP_X AS BEGIN NULL; END;' })).content[0].text).dryRun, true);
const { default: genTools } = await import('../tools/generic.js');
const gen = genTools.find(t => t.definition.name === 'mge_generic_raw_service');
assert.equal((await gen.handler({ serviceName: 'CRUDServiceProvider.saveRecord', payload: JSON.stringify({ dataSet: { rootEntity: 'DMEXE', dataRow: { localFields: { PLSQL: { $: 'ALTER TABLE AD_X ADD OBS CLOB' } } } } }) })).isError, true);

// ---------- mge_tela_criar_tabela: dry-run com o metadata.xml ----------
const { default: telaTools } = await import('../tools/construtor-telas.js');
const criar = telaTools.find(t => t.definition.name === 'mge_tela_criar_tabela');
assert.match(criar.definition.description, /criar uma tabela/);
const w = JSON.parse((await criar.handler({ nomeTabela: 'AD_NOVA', descricao: 'Nova', chavePrimaria: ['ID'], campoNumeracao: 'ID', campos: [{ nome: 'ID', descricao: 'ID', tipo: 'I' }, { nome: 'OBS', descricao: 'Obs', tipo: 'C' }] })).content[0].text);
assert.equal(w.dryRun, true);
assert.match(w.wouldSend.metadataXml, /<instance name="AD_NOVA"/);
// ---------- edição de botão: DMEXE, XML reconstruído no CLOB ----------
const cfg = '<actionConfig><javaCall codModulo="36" className="br.x.Gerar" refreshType="SEL"/></actionConfig>';
const bt = (await dry('mge_tela_editar_botao', { idBtnAcao: 7, campos: { DESCRICAO: 'Gerar PIX', CONFIG: cfg } })).requestBody;
assert.equal(bt.via, 'DMEXE');
assert.equal(bt.campos.CONFIG, cfg);
assert.match(bt.plsql, /UPDATE TSIBTA.*WHERE IDBTNACAO = 7/);
assert.ok(bt.plsql.includes(Buffer.from(cfg).toString('hex')));
assert.ok(!bt.plsql.includes(Buffer.from(cfg).toString('base64')));

// ---------- módulos Java ----------
const { default: mods } = await import('../tools/modulos.js');
const mod = (n) => mods.find(t => t.definition.name === n);
const m1 = JSON.parse((await mod('mge_modulo_salvar').handler({ descricao: 'PIX BB', resourceId: 'br.com.dmtecnologia.mota.pixbb' })).content[0].text);
assert.match(m1.wouldSend.requestBody, /rootEntity="ModuloAdicional".*<DESCRMODULO><!\[CDATA\[PIX BB\]\]><\/DESCRMODULO><RESOURCEID>/);
assert.ok(!m1.wouldSend.requestBody.includes('<key>'), 'sem codModulo = inclusão');
assert.equal((await mod('mge_modulo_salvar').handler({ descricao: 'x' })).isError, true, 'criar exige resourceId');
assert.match(JSON.parse((await mod('mge_modulo_remover_jar').handler({ codModulo: 36, codJar: 2 })).content[0].text).wouldSend.requestBody, /rootEntity="ArquivoModulo".*<CODJAR><!\[CDATA\[2\]\]>/);
assert.equal((await mod('mge_modulo_remover').handler({ codModulo: 0 })).isError, true);
assert.ok(READ_TOOLS.has('mge_modulo_listar'));
assert.match((await tool('mge_guia').handler({ tema: 'modulos' })).content[0].text, /MESMO class loader/);
assert.match(dicaPara('falha durante envio (HTTP 413)'), /divida o JAR/);
assert.match(m1.wouldSend.requestBody, /rootEntity="ModuloAdicional" resourceID="br\.com\.sankhya\.core\.cfg\.modulo\.java"/);
assert.equal(sent, 0, 'dry-run não pode chegar ao ERP');

// ---------- envio simulado: edição por DMEXE, sem saveRecord BotaoAcao ----------
writeFileSync(process.env.SANKHYA_COOKIES_PATH, JSON.stringify([{ name: 'JSESSIONID', value: 'SESSAOTESTE', path: '/mge' }]));
const posts = [];
axios.post = async (url, body) => { if (String(url).includes('DbExplorerSP.executeQuery')) return { data: { status: '1', responseBody: { rows: [['Produto']] } } }; posts.push({ url, body }); return { data: { status: '1', responseBody: {} } }; };
const real = await tool('mge_tela_editar_botao').handler({ idBtnAcao: 1037, campos: { CONFIG: cfg }, confirm: true });
assert.ok(!real.isError, real.content[0].text);
assert.equal(posts.length, 2);
assert.match(posts[1].url, /serviceName=TelasAdicionais.restartEntity/);
assert.match(posts[1].body, /<instancia nomeinst="Produto"\/>/);
assert.match(posts[0].url, /serviceName=CRUDServiceProvider\.saveRecord/);
assert.equal(posts[0].body.requestBody.dataSet.rootEntity, 'DMEXE');
assert.match(posts[0].body.requestBody.dataSet.dataRow.localFields.PLSQL.$, /WHERE IDBTNACAO = 1037/);
axios.post = original;

// ---------- guias e dicas ----------
for (const t of ['telas', 'campos', 'opcoes', 'propriedades', 'ligacoes', 'botoes-eventos', 'filtros-pesquisa', 'tabela-ddl', 'view', 'exportar-importar']) {
    assert.ok(TEMAS.includes(t), t);
    const r = await tool('mge_guia').handler({ tema: t });
    assert.equal(r.content[0].text, GUIAS[t]);
}
assert.match((await tool('mge_guia').handler({})).content[0].text, /tabela-ddl/);
assert.match((await tool('mge_guia').handler({ tema: 'upload-jar' })).content[0].text, /mge_modulo_upload_jar/);
assert.match(dicaPara('CORE_E03093 Já existe uma tabela com o nome AD_X'), /mge_tela_registrar_tabela_existente/);
assert.match(dicaPara('<result importado="false"/>'), /TSICOL/);
assert.equal(dicaPara('ok'), null);
// Toda ferramenta citada nos guias e nas instruções existe de verdade.
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
assert.match(index, /instructions: SERVER_INSTRUCTIONS/);
assert.match(index, /comDica\(await tool\.handler/);

async function withServer(allowWrite, fn) {
    const env = { ...process.env, SANKHYA_ALLOW_WRITE: allowWrite, SANKHYA_LOG_PATH: path.join(dir, `s-${allowWrite}.log`), SANKHYA_COOKIES_PATH: path.join(dir, `c-${allowWrite}.json`) };
    const client = new Client({ name: 'crud-test', version: '1' });
    await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], env, stderr: 'pipe' }));
    try { await fn(client); } finally { await client.close(); }
}
await withServer('true', async (c) => {
    assert.equal(c.getInstructions(), SERVER_INSTRUCTIONS);
    const nomes = new Set((await c.listTools()).tools.map(t => t.name));
    const citadas = new Set([...(Object.values(GUIAS).join('\n') + SERVER_INSTRUCTIONS).matchAll(/\bmge_[a-z0-9_]+\*?/g)].map(m => m[0]).filter(n => !n.endsWith('*')));
    // mge_modulo_preparar_upload_jar é acrescentada pelo gateway HTTP (core/jar-upload.js), não pelo servidor stdio.
    for (const n of citadas) assert.ok(nomes.has(n) || n === 'mge_modulo_preparar_upload_jar', `guia cita ferramenta inexistente: ${n}`);
    const res = (await c.listResources()).resources.map(r => r.uri);
    for (const t of TEMAS) assert.ok(res.includes(`sankhya://guides/construtor-telas/${t}`), t);
    for (const t of crud) assert.ok(nomes.has(t.definition.name), t.definition.name);
    // Uma só ferramenta se apresenta como a de "criar tabela"; as outras apontam para ela.
    const todas = (await c.listTools()).tools;
    assert.deepEqual(todas.filter(t => /USE ESTA|PRIMEIRO PASSO/.test(t.description)).map(t => t.name), ['mge_tela_criar_tabela']);
    for (const n of ['mge_dd_criar_tabela_personalizada', 'mge_dmexe']) assert.match(todas.find(t => t.name === n).description, /mge_tela_criar_tabela/, n);
});
await withServer('false', async (c) => {
    assert.match(c.getInstructions(), /mge_guia/);
    const nomes = (await c.listTools()).tools.map(t => t.name);
    assert.ok(nomes.includes('mge_guia'));
    for (const t of crud) assert.equal(nomes.includes(t.definition.name), READ_TOOLS.has(t.definition.name), t.definition.name);
});
rmSync(dir, { recursive: true, force: true });
console.log('construtor-telas-crud: OK');
