// mge_modulo_baixar_jar (#150), com ERP simulado: nenhuma chamada real.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = mkdtempSync(path.join(tmpdir(), 'sankhya-baixar-jar-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only',
    SANKHYA_ALLOW_WRITE: 'false', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json') });

function zip(nome, conteudo) {
    const n = Buffer.from(nome), c = Buffer.from(conteudo), d = zlib.deflateRawSync(c), crc = zlib.crc32(c);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc, 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(c.length, 22); l.writeUInt16LE(n.length, 26);
    const h = Buffer.alloc(46); h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(8, 10); h.writeUInt32LE(crc, 16); h.writeUInt32LE(d.length, 20); h.writeUInt32LE(c.length, 24); h.writeUInt16LE(n.length, 28);
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(30 + n.length + d.length, 16);
    return Buffer.concat([l, n, d, h, n, e]);
}

const { default: axios } = await import('axios');
const original = { get: axios.get, post: axios.post };
try {
    const { default: tools } = await import('../tools/modulos.js');
    const { setCachedSession } = await import('../core/session.js');
    const { conferirZip } = await import('../core/jar-download.js');
    const { criarArquivos, MAX_BYTES } = await import('../core/arquivos.js');
    const { READ_TOOLS } = await import('../core/tool-policy.js');
    const { TELAS_DA_FERRAMENTA } = await import('../core/perm-guard.js');
    const { checkBlocked, compileBlocked } = await import('../core/table-guard.js');
    const { MAX_JAR_BYTES } = await import('../core/upload-limits.js');
    const baixar = tools.find((t) => t.definition.name === 'mge_modulo_baixar_jar').handler;
    const jar = zip('br/com/Teste.class', 'conteudo da classe');

    let linhas, respostas, gets, sqls, logins;
    const preparar = (o = {}) => {
        linhas = o.linhas ?? [['modulo.jar', jar.length]];
        respostas = o.respostas ?? [{ status: 200, data: jar }];
        gets = []; sqls = []; logins = 0;
        setCachedSession({ jsessionid: 'sessao-teste', obtainedAt: Date.now() });
    };
    axios.post = async (url, body) => {
        if (/MobileLoginSP\.login/.test(url)) { logins++; return { status: 200, headers: {}, data: { status: '1', responseBody: { jsessionid: { $: 'sessao-nova' } } } }; }
        assert.match(url, /DbExplorerSP\.executeQuery/, 'só leitura');
        sqls.push(body.requestBody.sql);
        return { status: 200, data: { status: '1', responseBody: { rows: linhas } } };
    };
    axios.get = async (url, cfg) => { gets.push({ url: new URL(url), cfg }); return respostas[Math.min(gets.length, respostas.length) - 1]; };

    // caminho feliz: endereço nativo, bytes idênticos, hash certo
    preparar();
    let r = await baixar({ codModulo: 36, codJar: 2 });
    assert.ok(!r.isError, r.content[0].text);
    const info = JSON.parse(r.content[0].text);
    assert.deepEqual([info.bytes, info.classes, info.sha256], [jar.length, 1, createHash('sha256').update(jar).digest('hex')]);
    assert.ok(Buffer.from(r.content[1].resource.blob, 'base64').equals(jar));
    const q = gets[0].url.searchParams;
    assert.equal(gets[0].url.pathname, '/mge/download.mge');
    assert.deepEqual([q.get('fileName'), q.get('tableName'), JSON.parse(q.get('pkValues'))], ['sab://ARQUIVO', 'TSIJAR', { CODMODULO: 36, CODJAR: 2 }]);
    assert.match(gets[0].cfg.headers.Cookie, /JSESSIONID=sessao-teste/);
    assert.match(sqls[0], /DBMS_LOB\.GETLENGTH/);

    // o gateway troca o conteúdo por link, sem base64 na resposta
    const arq = criarArquivos();
    const entregue = arq.substituir(r, 'https://gw');
    assert.match(entregue.content[1].text, /ARQUIVO modulo\.jar .*https:\/\/gw\/arquivos\/[a-z]{32}/);
    assert.ok(!JSON.stringify(entregue).includes(jar.toString('base64')));
    // JAR segue o limite de 25 MiB; os demais tipos continuam em 15 MiB
    const grande = Buffer.alloc(MAX_BYTES + 1);
    assert.ok(arq.guardar({ nome: 'a.jar', tipo: 'application/java-archive', dados: grande }));
    assert.throws(() => arq.guardar({ nome: 'a.pdf', tipo: 'application/pdf', dados: grande }), /limite/);

    // descrição sem .jar ganha a extensão
    preparar({ linhas: [['Integração', jar.length]] });
    assert.equal(JSON.parse((await baixar({ codModulo: 1, codJar: 1 })).content[0].text).nomeArquivo, 'Integração.jar');

    // SQL Server usa DATALENGTH
    process.env.SANKHYA_DB_TYPE = 'sqlserver';
    preparar(); await baixar({ codModulo: 1, codJar: 1 });
    assert.match(sqls[0], /DATALENGTH/);
    process.env.SANKHYA_DB_TYPE = 'oracle';

    // recusas: nada é entregue
    const recusa = async (o, re, args = { codModulo: 1, codJar: 1 }) => {
        preparar(o); const x = await baixar(args);
        assert.equal(x.isError, true); assert.equal(x.content.length, 1); assert.match(x.content[0].text, re);
    };
    await recusa({ linhas: [] }, /não existe o JAR/); assert.equal(gets.length, 0);
    await recusa({ linhas: [['a.jar', null]] }, /sem conteúdo/); assert.equal(gets.length, 0);
    await recusa({ linhas: [['a.jar', MAX_JAR_BYTES + 1]] }, /limite/); assert.equal(gets.length, 0);
    await recusa({ linhas: [['a.jar', jar.length + 5]] }, /arquivo descartado/);
    await recusa({ respostas: [{ status: 500, data: Buffer.from('CORE_E00216') }] }, /HTTP 500\): CORE_E00216/); assert.equal(gets.length, 1);
    const ruim = Buffer.from(jar); ruim.writeUInt32LE(1, ruim.length - 22 - 'br/com/Teste.class'.length - 46 + 16);
    await recusa({ respostas: [{ status: 200, data: ruim }] }, /CRC/);
    await recusa({}, /inteiros positivos/, { codModulo: '1 OR 1=1', codJar: 1 }); assert.equal(sqls.length, 0);
    assert.throws(() => conferirZip(Buffer.from('nada')), /JAR íntegro/);

    // sessão expirada: refaz o login uma vez e só uma
    const login = { status: 200, data: Buffer.from('<html>login</html>') };
    preparar({ respostas: [login, { status: 200, data: jar }] });
    r = await baixar({ codModulo: 1, codJar: 1 });
    assert.ok(!r.isError, r.content[0].text); assert.deepEqual([gets.length, logins], [2, 1]);
    await recusa({ respostas: [{ status: 401, data: Buffer.from('Nao autorizado.') }] }, /não aceitou a sessão/); assert.equal(gets.length, 2);

    // travas
    assert.ok(READ_TOOLS.has('mge_modulo_baixar_jar'));
    assert.deepEqual(TELAS_DA_FERRAMENTA.mge_modulo_baixar_jar[0], ['br.com.sankhya.core.cfg.modulo.java']);
    assert.match(await checkBlocked('mge_modulo_baixar_jar', {}, compileBlocked(['TSI*'])), /TSIJAR/);
    console.log('jar-download: ok');
} finally {
    Object.assign(axios, original);
    rmSync(dir, { recursive: true, force: true });
}
