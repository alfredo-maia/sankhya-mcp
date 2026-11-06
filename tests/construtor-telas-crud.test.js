import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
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
const DS = (root, inner) => `<dataSet rootEntity="${root}" includePresentationFields="S"><entity path=""><fieldset list="*"/></entity><dataRow>${inner}</dataRow></dataSet>`;

// ---------- opções (TDDOPC) ----------
assert.equal((await dry('mge_tela_salvar_opcao', { nuCampo: 123, valor: 'A', descricao: 'Ativo' })).requestBody,
    DS('OpcaoCampo', '<localFields><VALOR><![CDATA[A]]></VALOR><OPCAO><![CDATA[Ativo]]></OPCAO><PADRAO><![CDATA[N]]></PADRAO></localFields><foreingKey><NUCAMPO><![CDATA[123]]></NUCAMPO></foreingKey>'));
assert.equal((await dry('mge_tela_salvar_opcao', { nuCampo: 123, valor: 'A', descricao: 'Ativa', alterar: true })).requestBody,
    DS('OpcaoCampo', '<localFields><OPCAO><![CDATA[Ativa]]></OPCAO></localFields><key><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[A]]></VALOR></key>'));
const troca = (await dry('mge_tela_salvar_opcao', { nuCampo: 123, valor: 'B', descricao: 'Ativo', valorAnterior: 'A' })).requestBody;
assert.ok(troca.includes('<key><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[B]]></VALOR></key><oldKey><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[A]]></VALOR></oldKey>'), troca);
assert.equal((await tool('mge_tela_salvar_opcao').handler({ nuCampo: 1, valor: 'X'.repeat(16), descricao: 'x' })).isError, true);
assert.equal((await dry('mge_tela_remover_opcao', { nuCampo: 123, valor: 'A' })).requestBody,
    '<entity rootEntity="OpcaoCampo"><id><NUCAMPO><![CDATA[123]]></NUCAMPO><VALOR><![CDATA[A]]></VALOR></id></entity>');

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
assert.equal(sent, 0, 'dry-run não pode chegar ao ERP');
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
    for (const n of citadas) assert.ok(nomes.has(n), `guia cita ferramenta inexistente: ${n}`);
    const res = (await c.listResources()).resources.map(r => r.uri);
    for (const t of TEMAS) assert.ok(res.includes(`sankhya://guides/construtor-telas/${t}`), t);
    for (const t of crud) assert.ok(nomes.has(t.definition.name), t.definition.name);
});
await withServer('false', async (c) => {
    assert.match(c.getInstructions(), /mge_guia/);
    const nomes = (await c.listTools()).tools.map(t => t.name);
    assert.ok(nomes.includes('mge_guia'));
    for (const t of crud) assert.equal(nomes.includes(t.definition.name), READ_TOOLS.has(t.definition.name), t.definition.name);
});
rmSync(dir, { recursive: true, force: true });
console.log('construtor-telas-crud: OK');
