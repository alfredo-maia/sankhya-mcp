// mge_modulo_baixar_jar no modo API Gateway (#159): BLOB lido por SELECT. ERP simulado.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = mkdtempSync(path.join(tmpdir(), 'sankhya-jar-gw-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_DB_TYPE: 'oracle',
    SANKHYA_TRANSPORT: 'gateway', SANKHYA_GATEWAY_CLIENT_ID: 'c', SANKHYA_GATEWAY_CLIENT_SECRET: 's', SANKHYA_GATEWAY_X_TOKEN: 'x',
    SANKHYA_BASE_URL: 'https://api.sankhya.com.br', SANKHYA_MGE_USER: '', SANKHYA_MGE_PASS: '', SANKHYA_ALLOW_WRITE: 'false',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json') });

// ZIP de uma entrada sem compressão, para o tamanho ser previsível
function zip(c) {
    const n = Buffer.from('br/com/Teste.class'), crc = zlib.crc32(c);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt32LE(crc, 14); l.writeUInt32LE(c.length, 18); l.writeUInt32LE(c.length, 22); l.writeUInt16LE(n.length, 26);
    const h = Buffer.alloc(46); h.writeUInt32LE(0x02014b50, 0); h.writeUInt32LE(crc, 16); h.writeUInt32LE(c.length, 20); h.writeUInt32LE(c.length, 24); h.writeUInt16LE(n.length, 28);
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(30 + n.length + c.length, 16);
    return Buffer.concat([l, n, c, h, n, e]);
}

const { default: axios } = await import('axios');
const original = { get: axios.get, post: axios.post };
try {
    const { default: tools } = await import('../tools/modulos.js');
    const baixar = tools.find((t) => t.definition.name === 'mge_modulo_baixar_jar').handler;
    let jar, sqls, alterar, tamanho;
    axios.get = async () => { throw new Error('não pode usar o download da sessão'); };
    axios.post = async (url, body, cfg) => {
        if (/\/authenticate$/.test(url)) return { status: 200, data: { access_token: 'jwt', expires_in: 300 } };
        assert.match(url, /^https:\/\/api\.sankhya\.com\.br\/gateway\/v1\/mge\/service\.sbr\?serviceName=DbExplorerSP\.executeQuery/);
        assert.equal(cfg.headers.Authorization, 'Bearer jwt'); assert.equal(cfg.headers.Cookie, undefined);
        const { sql } = body.requestBody; sqls.push(sql); assert.match(sql, /^SELECT /);
        const mssql = process.env.SANKHYA_DB_TYPE === 'sqlserver';
        assert.doesNotMatch(sql, mssql ? /DBMS_LOB|DUAL|RAWTOHEX/ : /DATALENGTH|CROSS JOIN|TOP \(/, 'dialeto do banco do cliente');
        if (/GETLENGTH|DATALENGTH/.test(sql)) return { data: { status: '1', responseBody: { rows: tamanho === null ? [] : [['modulo.jar', tamanho ?? jar.length]] } } };
        assert.match(sql, /J\.CODMODULO = 10 AND J\.CODJAR = 1 ORDER BY N\.PARTE$/);
        const ini = Number(/(?:LEVEL|NULL\)\)) \+ (\d+)/.exec(sql)[1]), n = Number(/(?:LEVEL <= |TOP \()(\d+)/.exec(sql)[1]);
        assert.ok(n <= 500);
        const rows = Array.from({ length: n }, (_, i) => [mssql ? String(ini + i + 1) : ini + i + 1, // bigint do SQL Server chega como texto
             jar.subarray((ini + i) * 2000, (ini + i + 1) * 2000).toString('hex').toUpperCase()]);
        return { data: alterar?.(rows, sqls.length) ?? { status: '1', responseBody: { rows } } };
    };
    const rodar = async (bytes, o = {}) => {
        jar = zip(randomBytes(bytes)); sqls = []; alterar = o.alterar; tamanho = o.tamanho;
        return baixar({ codModulo: 10, codJar: 1 });
    };
    const casca = zip(Buffer.alloc(0)).length;

    // bytes idênticos: uma parte, limite exato de parte, limite exato de chamada e várias chamadas
    for (const banco of ['oracle', 'sqlserver']) for (const [total, chamadas] of [[500, 1], [2000, 1], [2001, 1], [1000000, 1], [1000001, 2], [2500123, 3]]) {
        process.env.SANKHYA_DB_TYPE = banco;
        const r = await rodar(total - casca);
        assert.ok(!r.isError, r.content[0].text);
        assert.equal(jar.length, total);
        assert.ok(Buffer.from(r.content[1].resource.blob, 'base64').equals(jar), `bytes de ${total}`);
        const info = JSON.parse(r.content[0].text);
        assert.deepEqual([info.bytes, info.sha256], [total, createHash('sha256').update(jar).digest('hex')]);
        assert.equal(sqls.length, chamadas + 1);
    }

    process.env.SANKHYA_DB_TYPE = 'oracle';

    // nada incompleto ou trocado é entregue
    const recusa = async (o, re, bytes = 5000) => { const r = await rodar(bytes, o); assert.equal(r.isError, true); assert.equal(r.content.length, 1); assert.match(r.content[0].text, re); };
    const ok = (rows) => ({ status: '1', responseBody: { rows } });
    await recusa({ alterar: (r) => ok(r.slice(1)) }, /incompleta/);
    await recusa({ alterar: (r) => ok([...r].reverse()) }, /incompleta/);
    await recusa({ alterar: (r) => { r[0][1] = r[0][1].slice(2); return ok(r); } }, /parte 1 de 3/);
    await recusa({ alterar: (r) => { r[1][1] = null; return ok(r); } }, /parte 2 de 3/);
    await recusa({ alterar: (r) => { r[1][1] = `${r[1][1][0] === '0' ? '1' : '0'}${r[1][1].slice(1)}`; return ok(r); } }, /CRC/);
    await recusa({ alterar: () => ({ status: '0', statusMessage: 'requer acesso a tela DbExplorer' }) }, /recusou a leitura.*DbExplorer/);
    await recusa({ tamanho: null }, /não existe o JAR/); assert.equal(sqls.length, 1);
    await recusa({ tamanho: 25 * 1024 * 1024 + 1 }, /limite/); assert.equal(sqls.length, 1);
    console.log('jar-download-gateway: ok');
} finally {
    Object.assign(axios, original);
    rmSync(dir, { recursive: true, force: true });
}
