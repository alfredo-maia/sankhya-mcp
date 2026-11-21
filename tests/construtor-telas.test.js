// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const dir = mkdtempSync(path.join(tmpdir(), 'construtor-telas-test-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });

const { buildMetadataXml, validateMetadataSpec, readZipEntries } = await import('../core/construtor-telas.js');
const { default: tools, GUIA } = await import('../tools/construtor-telas.js');
const { READ_TOOLS } = await import('../core/tool-policy.js');
const byName = new Map(tools.map(t => [t.definition.name, t]));

// ---------- 1. metadata.xml de uma tabela criada por DDL (caso AD_TGSPIX) ----------
const spec = {
    nomeTabela: 'AD_TGSPIX', descricao: 'PIX BB', chavePrimaria: ['NUPIX'], campoNumeracao: 'NUPIX',
    campos: [
        { nome: 'NUPIX', descricao: 'Nº PIX', tipo: 'I' },
        { nome: 'NUNOTA', descricao: 'Nº único', tipo: 'I', permiteNulo: false },
        { nome: 'STATUS', descricao: 'Status', tipo: 'S', tamanho: 1, apresentacao: 'O', opcoes: [{ valor: 'P', descricao: 'Pendente', padrao: true }, { valor: 'Q', descricao: 'Pago' }] },
        { nome: 'QRCODE', descricao: 'Copia e cola', tipo: 'C', propriedades: { visivel: 'S' } }
    ],
    ligacoes: [{ entidade: 'CabecalhoNota', tabela: 'TGFCAB', campos: [{ local: 'NUNOTA', destino: 'NUNOTA' }] }]
};
const xml = buildMetadataXml(spec);
for (const frag of ['<instance name="AD_TGSPIX" isUpdate="false">', '<tableInfo name="AD_TGSPIX" sequenceType="A" sequenceField="NUPIX">',
    '<primaryKey><NUPIX/></primaryKey>', 'name="QRCODE" systemField="N" dataType="C"', 'name="NUPIX" systemField="N" dataType="I" presentationType="P" allowNull="N"', 'allowDefault="S"',
    'name="NUNOTA" systemField="N" dataType="I" presentationType="P" allowNull="N"', '<option value="P" default="S">Pendente</option>',
    '<prop name="visivel">S</prop>', '<category><![CDATA[null]]></category>', '<telaDescription><![CDATA[null]]></telaDescription>',
    '<urlConnection><![CDATA[jdbc:oracle:thin]]></urlConnection>', '<targetInfo tableName="TGFCAB" systemInstance="S"/>',
    '<field localName="NUNOTA" targetName="NUNOTA"/>']) assert.ok(xml.includes(frag), `faltou no metadata.xml: ${frag}`);
// description sempre; expression só quando há expressão, como no exportarEntidade real.
assert.equal((xml.match(/<field name=/g) || []).length, 4);
assert.equal((xml.match(/<expression>/g) || []).length, 0, 'sem expressão não vai <expression> (igual ao export real)');
assert.match(buildMetadataXml({ ...spec, nomeInstancia: 'TGSPIX' }), /<instance name="TGSPIX" isUpdate="false">/);
assert.ok(validateMetadataSpec({ ...spec, nomeTabela: 'TGSPIX' }).some(e => /AD_/.test(e)));
assert.ok(validateMetadataSpec({ ...spec, chavePrimaria: ['NAOEXISTE'] }).some(e => /PK/.test(e)));
assert.ok(validateMetadataSpec({ ...spec, campos: [{ nome: 'X', descricao: 'x', tipo: 'Z' }], chavePrimaria: ['X'] }).some(e => /tipo/.test(e)));
assert.throws(() => buildMetadataXml({ ...spec, campos: [] }));

// ---------- 2. ZIP com descritor de dados, como o ZipOutputStream do Java ----------
function zip(name, content) {
    const data = zlib.deflateRawSync(content), n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(0, 42);
    const head = Buffer.concat([local, n, data]);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
    end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(head.length, 16);
    return Buffer.concat([head, central, n, end]);
}
assert.equal(readZipEntries(zip('metadata.xml', Buffer.from(xml))).get('metadata.xml').toString(), xml);
assert.throws(() => readZipEntries(Buffer.from('não é zip')));

// ---------- 3. definições: toda tool explica o que faz e aponta o guia ----------
const TELAS = ['buscaAtributosCamposAdicionais', 'buscarAtributosFiltro', 'salvarAtributosFiltro', 'exportarEntidade', 'importarEntidade',
    'carregarCamposApresentacao', 'carregarCamposTabela', 'converterTabelaParaView', 'definirCampoComoPK', 'removerCampoPK',
    'importField', 'salvaAtributosCamposAdicionais', 'saveDefaultValueAndSetNotNull', 'salvarCampoApresentacaoRelacionamento',
    'saveAtributosTabelaPersonalizada', 'setOpcaoPadrao', 'buscarInstanciasByPk', 'salvarLigacaoInstancias', 'getCategories',
    'getCategoriesFormulariosProcesso', 'createUserTableFormulariosProcesso', 'managesInstanceProperties'];
const fonte = (await import('node:fs')).readFileSync(new URL('../tools/construtor-telas.js', import.meta.url), 'utf8');
for (const s of TELAS) assert.ok(fonte.includes(`"${s}"`) || fonte.includes(`.${s}"`), `serviço sem ferramenta: ${s}`);
for (const t of tools) {
    const d = t.definition;
    assert.match(d.name, /^mge_tela_/);
    assert.ok(d.description.length > 120, `${d.name}: descrição curta demais para a LLM decidir quando usar`);
    assert.ok(d.description.includes(GUIA), `${d.name}: descrição sem o guia`);
    const leitura = READ_TOOLS.has(d.name);
    assert.equal(leitura, !('confirm' in d.inputSchema.properties), `${d.name}: leitura/escrita incoerente com READ_TOOLS`);
    assert.match(d.description, leitura ? /Somente leitura/ : /ESCRITA NO ERP/);
}

// ---------- 4. dry-run: XML exato, sem nenhuma chamada HTTP ----------
const { default: axios } = await import('axios');
const original = { post: axios.post, get: axios.get };
let sent = [];
axios.post = async (...p) => { sent.push(p); throw new Error('chamada HTTP inesperada'); };
axios.get = axios.post;
const dry = async (name, args) => {
    const r = await byName.get(name).handler(args);
    assert.ok(!r.isError, `${name}: ${r.content[0].text}`);
    const j = JSON.parse(r.content[0].text);
    assert.equal(j.dryRun, true, name);
    return j.wouldSend;
};
const casos = {
    mge_tela_salvar_painel_filtros: [{ nomeTabela: 'AD_X', campos: [{ nuCampo: 10, atributos: { filterLabel: 'Parceiro' } }] }, '<atributos NOMETAB="AD_X"><campo NUCAMPO="10"><atributo NOME="filterLabel" VALOR="Parceiro"/></campo></atributos>'],
    mge_tela_salvar_atributos_campo: [{ nuCampo: 10, nomeInstancia: 'AD_X', atributos: { nullable: 'N' } }, '<atributos NUCAMPO="10" NOMEINSTANCIA="AD_X"><atributo NOME="nullable" VALOR="N"/></atributos>'],
    mge_tela_definir_valor_padrao_not_null: [{ nuCampo: 10, nomeInstancia: 'AD_X', valor: '0' }, '<valorPadrao NUCAMPO="10" NOMEINSTANCIA="AD_X" valor="0"/>'],
    mge_tela_salvar_campo_apresentacao_ligacao: [{ nuCampoOrigem: 10, campoApresentacao: 'NOMEPARC' }, '<campoApresentacao nuCampoOrigem="10" nomeCampoApresentacao="NOMEPARC"/>'],
    mge_tela_salvar_atributos_tabela: [{ nomeInstancia: 'AD_X', nomeTabela: 'AD_X', expressao: '', nuCampoApresentacao: 11 }, '<tabela instancia="AD_X" nome="AD_X"><expressao><![CDATA[]]></expressao><campoApresentacao nuCampo="11"/></tabela>'],
    mge_tela_definir_opcao_padrao: [{ nuCampo: 10, valorOpcao: 'P' }, '<campo nuCampo="10" opcaoPadrao="P"/>'],
    mge_tela_definir_campo_pk: [{ nomeTabela: 'AD_V', nuCampo: 10 }, '<params nomeTab="AD_V" nuCampo="10"/>'],
    mge_tela_remover_campo_pk: [{ nomeTabela: 'AD_V', nuCampo: 10 }, '<params nuCampo="10" nomeTab="AD_V"/>'],
    mge_tela_converter_para_view: [{ nomeInstancia: 'AD_V' }, '<instancia nomeinst="AD_V" confirmado="false"/>'],
    mge_tela_importar_campo_ligado: [{ nuInstanciaLocal: 500, nuInstanciaOrigem: 2, campos: [{ nome: 'CODPARC', descricao: 'Parceiro' }] }, '<relationship instanceNum="500" childInstanceNum="2"><field name="CODPARC" description="Parceiro"/></relationship>'],
    mge_tela_salvar_filtro_formulario: [{ instanciaOrigem: 'AD_A', instanciaDestino: 'AD_B', expressao: 'this.X = 1' }, '<param NUINSTORIG="AD_A" NUINSTDEST="AD_B" EXPRESSAO="this.X = 1"/>'],
    mge_tela_salvar_config_pesquisa: [{ nuInstancia: 500, nomeInstancia: 'AD_X', orderBy: 'CODIGO DESC', limit: '500' }, '<params save="true" nuInstancia="500" nomeInstancia="AD_X" orderBy="CODIGO DESC" limit="500"/>'],
    mge_tela_criar_formulario_processo: [{ nome: 'FORM', descricao: 'Form', tipoTela: 'CP' }, '<table name="FORM" description="Form" tipoTela="CP"><pk></pk></table>'],
    mge_tela_ajuda_remover: [{ caminho: 'Telas/AD_X' }, '<config path="Telas/AD_X"/>']
};
for (const [name, [args, esperado]] of Object.entries(casos)) {
    const w = await dry(name, args);
    assert.equal(w.requestBody, esperado, name);
    assert.match(w.serviceName, /^(TelasAdicionais|HelpTelasAdicionaisSP)\./);
}
const reg = await dry('mge_tela_registrar_tabela_existente', spec);
assert.equal(reg.metadataXml, xml);
assert.match(reg.passo1, /text\/xml/);
assert.equal((await byName.get('mge_tela_registrar_tabela_existente').handler({ ...spec, nomeTabela: 'X' })).isError, true);
assert.equal((await byName.get('mge_tela_importar_metadados').handler({ metadataXml: '<x/>' })).isError, true);
assert.equal((await byName.get('mge_tela_salvar_painel_filtros').handler({})).isError, true);
assert.equal((await byName.get('mge_tela_ajuda_salvar').handler({ caminho: 'a', pdfBase64: Buffer.from('não pdf').toString('base64') })).isError, true);
assert.equal(sent.length, 0, 'dry-run e validação não podem chegar ao ERP');

// ---------- 5. confirm=true: upload e importarEntidade na MESMA sessão ----------
const { setCachedSession } = await import('../core/session.js');
setCachedSession({ jsessionid: 'sessao-a', obtainedAt: Date.now() });
const finish = '<script>if(true){var toEval="";} window.close();</script>';
axios.post = async (url, payload, options) => {
    sent.push({ url, payload, options });
    if (url.includes('sessionUpload.mge')) {
        assert.ok(payload.getBuffer().includes(Buffer.from('<instance name="AD_TGSPIX" isUpdate="false">')));
        assert.match(payload.getBuffer().toString(), /Content-Type: text\/xml/);
        setCachedSession({ jsessionid: 'sessao-b', obtainedAt: Date.now() }); // relogin concorrente não pode trocar a sessão
        return { status: 200, data: finish };
    }
    assert.match(url, /serviceName=TelasAdicionais.importarEntidade/);
    assert.equal(options.headers.Cookie, 'JSESSIONID=sessao-a');
    const key = new URL(sent[0].url).searchParams.get('sessionkey');
    assert.ok(payload.includes(`<importacaoMetadados fileKey="${key}"/>`), payload);
    return { status: 200, data: '<serviceResponse status="1"><responseBody><instances><instance name="AD_TGSPIX"/></instances></responseBody></serviceResponse>' };
};
const ok = await byName.get('mge_tela_registrar_tabela_existente').handler({ ...spec, confirm: true });
assert.ok(!ok.isError, ok.content[0].text);
assert.match(ok.content[0].text, /AD_TGSPIX/);
assert.equal(sent.length, 2);

// ---------- 5b. sessão em cache expirada: abre outra e refaz o fluxo inteiro uma vez ----------
sent = [];
setCachedSession({ jsessionid: 'velha', obtainedAt: Date.now() });
let relogins = 0;
axios.post = async (url, payload, options) => {
    sent.push(url);
    if (url.includes('MobileLoginSP')) { relogins++; return { status: 200, data: { status: '1', responseBody: { jsessionid: { $: 'nova' } } } }; }
    const s = options.headers.Cookie;
    if (url.includes('sessionUpload.mge')) return { status: 200, data: finish };
    if (s === 'JSESSIONID=velha') return { status: 200, data: '<serviceResponse status="3"><statusMessage><![CDATA[Não autorizado.]]></statusMessage></serviceResponse>' };
    return { status: 200, data: '<serviceResponse status="1"><responseBody><instances><instance name="AD_TGSPIX"/></instances></responseBody></serviceResponse>' };
};
const retry = await byName.get('mge_tela_registrar_tabela_existente').handler({ ...spec, confirm: true });
assert.match(retry.content[0].text, /AD_TGSPIX/, retry.content[0].text);
assert.equal(sent.filter(u => u.includes('importarEntidade')).length, 2, 'refaz o fluxo uma vez com a sessão nova');
assert.equal(relogins, 1);

// ---------- 6. exportar: baixa o ZIP na mesma sessão e devolve o metadata.xml ----------
sent = [];
setCachedSession({ jsessionid: 'sessao-c', obtainedAt: Date.now() });
axios.post = async (url, payload, options) => {
    sent.push(url);
    assert.match(url, /exportarEntidade/);
    assert.ok(payload.includes('<entity nuInstancia="500"/>'));
    assert.equal(options.headers.Cookie, 'JSESSIONID=sessao-c');
    return { status: 200, data: '<serviceResponse status="1"><responseBody><file name="ABC123"/></responseBody></serviceResponse>' };
};
axios.get = async (url, options) => {
    sent.push(url);
    assert.match(url, /visualizadorArquivos\.mge\?hidemail=S&download=S&chaveArquivo=ABC123/);
    assert.equal(options.headers.Cookie, 'JSESSIONID=sessao-c');
    return { data: zip('metadata.xml', Buffer.from(xml)) };
};
const exp = JSON.parse((await byName.get('mge_tela_exportar_entidade').handler({ nuInstancia: 500 })).content[0].text);
assert.equal(exp.metadataXml, xml);
assert.equal(sent.length, 2);
Object.assign(axios, original);

// ---------- 7. servidor MCP: leitura x escrita, guia publicado ----------
async function withServer(allowWrite, fn) {
    const env = { ...process.env, SANKHYA_ALLOW_WRITE: allowWrite, SANKHYA_LOG_PATH: path.join(dir, `srv-${allowWrite}.log`), SANKHYA_COOKIES_PATH: path.join(dir, `c-${allowWrite}.json`) };
    const client = new Client({ name: 'construtor-telas-test', version: '1' });
    await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], env, stderr: 'pipe' }));
    try { await fn(client); } finally { await client.close(); }
}
await withServer('false', async (c) => {
    const names = (await c.listTools()).tools.map(t => t.name);
    for (const t of tools) assert.equal(names.includes(t.definition.name), READ_TOOLS.has(t.definition.name), t.definition.name);
    const guia = await c.readResource({ uri: GUIA });
    assert.match(guia.contents[0].text, /mge_tela_registrar_tabela_existente/);
    assert.match(guia.contents[0].text, /TSICOL/);
});
await withServer('true', async (c) => {
    const list = (await c.listTools()).tools;
    for (const t of tools) assert.ok(list.some(x => x.name === t.definition.name), t.definition.name);
    assert.match(list.find(t => t.name === 'mge_dmexe').description, /é recusado.*mge_tela_criar_tabela/);
    assert.match(list.find(t => t.name === 'mge_tela_importar_campos_fisicos').description, /TSICOL/);
    assert.match(list.find(t => t.name === 'mge_dd_criar_tabela_personalizada').description, /DETALHE.*mge_tela_criar_tabela/);
});
rmSync(dir, { recursive: true, force: true });
console.log('construtor-telas: OK');
