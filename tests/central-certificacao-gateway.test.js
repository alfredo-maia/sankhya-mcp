// Observação da Central de Certificações (#161) ponta a ponta: gateway HTTP real, portal e ERP
// simulados. A resposta tem de ser idêntica com a observação desligada, ligada, com erro e com o ERP
// lento, no modo legado e no API Gateway; só a auditoria ganha o resumo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';

const sqls = []; // {emp, sql}
const erp = http.createServer((req, res) => {
    let corpo = ''; req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/authenticate') return res.end(JSON.stringify({ access_token: 'jwt', expires_in: 300 }));
        if (/MobileLoginSP\.login/.test(req.url)) return res.end(JSON.stringify({ status: '1', responseBody: { jsessionid: { $: 'S1' } } }));
        const emp = /^\/gateway/.test(req.url) ? 'gw' : req.url.split('/')[1];
        const sql = JSON.parse(corpo || '{}').requestBody?.sql ?? ''; sqls.push({ emp, sql });
        const envia = (cols, rows) => res.end(JSON.stringify({ status: '1', responseBody: { fieldsMetadata: cols.map((name) => ({ name })), rows } }));
        if (/STP_GET_CODUSULOGADO/.test(sql)) return envia(['CODUSU', 'NOMEUSU'], [[7, 'INTEGRA']]);
        if (/FROM TSIUSU/.test(sql)) return envia(['CODUSU', 'CODGRUPO', 'DTLIMACESSO'], [[7, 5, null]]);
        if (/CURRENT_SCHEMA/.test(sql)) return envia(['N'], [['SANKHYA']]);
        if (/OBJECT_TYPE IN \('FUNCTION'/.test(sql)) return envia(['N'], []);
        if (/FROM TDDINS/.test(sql) && /'TGFVAR'|'TGFCUS'/.test(sql)) return envia(['NOMEINSTANCIA', 'NOMETAB', 'RESOURCEID'], []);
        if (/FROM TDDINS/.test(sql)) return envia(['NOMEINSTANCIA', 'NOMETAB', 'RESOURCEID'], [['CabecalhoNota', 'TGFCAB', 'tela.notas']]);
        if (/FROM TDDPER/.test(sql)) return envia(['IDACESSO', 'CODUSU', 'CODGRUPO', 'ACESSO'], [...sql.matchAll(/'([a-zA-Z.]+)'/g)].map((m) => [m[1], 7, 0, 'F'.repeat(16)]));
        if (/FROM TGFCER/.test(sql)) {
            if (emp === 'erro' || emp === 'aplicaerro') return res.end(JSON.stringify({ status: '0', statusMessage: 'ORA-00942' }));
            if (emp === 'trocaa') return setTimeout(() => envia(['CODREGRA'], []), 1200);
            if (emp === 'semregra' || /CHAVE = 8\b/.test(sql)) return envia(['CODREGRA'], []);
            if (emp === 'lento') return undefined; // nunca responde
            return envia(['CODREGRA', 'DESCRREGRA', 'TIPO', 'INSTPRINC', 'INSTSEC', 'ATIVO', 'FILTRAR', 'ITENSATIVOS'], [[1, 'SEGREDO', 'P', 'Empresa', null, 'S', 'S', 1]]);
        }
        if (/FROM TSIPAR/.test(sql)) return envia(['CHAVE', 'LOGICO', 'TEXTO'], [['SANWCOREVER', null, '4.36b145']]);
        if (/^SELECT NUNOTA FROM \(SELECT CCT/.test(sql)) return envia(['NUNOTA', 'CODEMP'], [[1, 1]]);
        if (/^SELECT NUNOTA FROM TGFCAB$/.test(sql)) return envia(['NUNOTA', 'CODEMP'], [[1, 1], [2, 3]]);
        return envia(['X'], []);
    });
});
erp.listen(0, '127.0.0.1'); await once(erp, 'listening');
const api = `http://127.0.0.1:${erp.address().port}`;
const aplicar = { security: { centralCertificacao: 'aplicar' } };
const observar = { security: { centralCertificacao: 'observar' } };
const base = (emp, extra = {}) => ({ name: emp, environment: 'producao', baseUrl: `${api}/${emp}`, databaseType: 'oracle', erpPermissions: true, erpCodUsu: 7, ...extra });
const gw = { baseUrl: 'https://api.sankhya.com.br', apiType: 'gateway', secrets: { gwClientId: 'c', gwClientSecret: 's', gwToken: 'x' }, erpCodUsu: 99 };
const clients = {
    desligada: base('desligada'), ligada: base('ligada', { features: observar }), erro: base('erro', { features: observar }), lento: base('lento', { features: observar }),
    gwdesligada: base('gwdesligada', gw), gwligada: base('gwligada', { ...gw, features: observar }),
    aplica: base('aplica', { features: aplicar }), gwaplica: base('gwaplica', { ...gw, features: aplicar }), // trava de telas desligada (caso da NOVA): o usuário confirmado vale mesmo assim
    semtrava: base('semtrava', { features: observar, erpPermissions: false }), aplicasemtrava: base('aplicasemtrava', { features: aplicar, erpPermissions: false }),
    semusuario: base('semusuario', { features: aplicar, erpPermissions: false, erpCodUsu: null }),
    trocaa: base('trocaa', { features: aplicar }), trocab: base('trocab', { features: aplicar }), semregra: base('semregra', { features: aplicar }), aplicaerro: base('aplicaerro', { features: aplicar }),
};
const comuns = Object.keys(clients).filter((k) => !/^troca/.test(k)); // os da troca entram com o cache vazio
const TOKEN = 'smcp_central-certificacao-test-only';
const portal = await startFakePortal({ clients, tokens: { [TOKEN]: Object.fromEntries(Object.keys(clients).map((k) => [k, 'read'])) } });
const dir = mkdtempSync(path.join(tmpdir(), 'central-gateway-'));
const livre = http.createServer().listen(0, '127.0.0.1'); await once(livre, 'listening');
const porta = livre.address().port; await new Promise((r) => livre.close(r));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, HOME: dir, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(porta),
        SANKHYA_GATEWAY_API_URL: `${api}/gateway/v1`, SANKHYA_GATEWAY_AUTH_URL: `${api}/authenticate`, SANKHYA_GATEWAY_CONFIG: path.join(dir, 'nao-existe.json') } });
let stderr = ''; gateway.stderr.on('data', (c) => { stderr += c; });
const abertos = [];
const ate = async (cond, ms, msg) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) assert.fail(msg); await new Promise((r) => setTimeout(r, 50)); } };
const auditoria = (id) => portal.calls.find((c) => c.path === '/internal/tool-call' && c.dto.clientId === id && c.dto.tool === 'mge_dbexplorer_query')?.dto;
try {
    await ate(() => stderr.includes('gateway rodando'), 10000, 'gateway não subiu');
    const respostas = {}; const tempos = {}; const cli = {};
    await Promise.all(comuns.map(async (id) => {
        const c = new Client({ name: 'central-test', version: '1' }); abertos.push(c); cli[id] = c;
        const url = new URL(`http://127.0.0.1:${porta}/mcp`); url.searchParams.set('profile', id);
        await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
        const t = Date.now();
        respostas[id] = await c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT NUNOTA FROM TGFCAB' } });
        tempos[id] = Date.now() - t;
    }));
    assert.ok(!respostas.desligada.isError, JSON.stringify(respostas.desligada));
    for (const id of ['ligada', 'erro', 'lento', 'semtrava']) assert.deepEqual(respostas[id], respostas.desligada, `legado ${id}: resposta idêntica`);
    assert.ok(!respostas.gwdesligada.isError, JSON.stringify(respostas.gwdesligada));
    assert.deepEqual(respostas.gwligada, respostas.gwdesligada, 'API Gateway: resposta idêntica');
    assert.ok(tempos.lento < 4500, `a pessoa não espera a observação (${tempos.lento} ms)`);

    // ── Aplicar ──
    assert.deepEqual(respostas.semregra, respostas.desligada, 'pessoa sem regra: resposta idêntica');
    assert.ok(sqls.some((s) => s.emp === 'semregra' && s.sql === 'SELECT NUNOTA FROM TGFCAB'), 'e a consulta vai ao ERP sem mudança');
    assert.match(respostas.aplicaerro.content[0].text, /RECUSADO.*tentar de novo/); assert.ok(respostas.aplicaerro.isError);
    assert.ok(respostas.semusuario.isError && !sqls.some((s) => s.emp === 'semusuario' && /TGFCAB/.test(s.sql)), 'sem usuário confirmado, nada vai ao ERP');
    for (const id of ['aplica', 'gwaplica', 'aplicasemtrava']) {
        assert.ok(!respostas[id].isError, JSON.stringify(respostas[id]));
        assert.match(respostas[id].content.at(-1).text, /^AVISO: resultado filtrado.*TGFCAB por Empresa/);
        assert.ok(!sqls.some((s) => s.sql === 'SELECT NUNOTA FROM TGFCAB' && s.emp === id), 'a consulta sem filtro nunca vai ao ERP');
    }
    // herança: TGFVAR não tem tela; segue a nota só em Aplicar, e a observação anota que liberaria
    const VAR = { name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT NUNOTA FROM TGFVAR' } };
    for (const id of ['desligada', 'ligada']) assert.match((await cli[id].callTool(VAR)).content[0].text, /RECUSADO/, id);
    assert.ok(!(await cli.aplica.callTool(VAR)).isError, 'TGFVAR abre pela nota');
    assert.ok(sqls.some((s) => /FROM TGFVAR CCT WHERE .*NOT EXISTS \(SELECT 1 FROM TGFITE/.test(s.sql)), 'com o filtro das duas notas');
    // trocar de cliente no meio de uma chamada não leva a consulta de um para o outro
    const m = new Client({ name: 'troca-test', version: '1' }); abertos.push(m);
    await m.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${porta}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    const sel = (cliente) => m.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente } });
    await sel('trocaa'); await new Promise((r) => setTimeout(r, 0));
    const antes = sqls.length;
    const emVoo = m.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT NUNOTA FROM TGFCAB C' } });
    await ate(() => sqls.slice(antes).some((s) => s.emp === 'trocaa' && /TGFCER/.test(s.sql)) || sqls.length > antes, 5000, 'chamada não começou');
    await sel('trocab');
    assert.match((await emVoo).content[0].text, /cliente ativo foi trocado/);
    assert.ok(!sqls.some((s) => /^SELECT NUNOTA FROM TGFCAB C/.test(s.sql)), 'nada foi enviado');
    const deVar = (id) => portal.calls.filter((c) => c.path === '/internal/tool-call' && c.dto.clientId === id).map((c) => c.dto.certificacao?.status);
    await ate(() => deVar('ligada').includes('liberaria'), 6000, 'observar anota o que a herança abriria');

    await ate(() => comuns.every(auditoria), 9000, 'toda chamada é auditada, mesmo com o ERP lento');
    for (const id of ['desligada', 'gwdesligada']) {
        assert.equal(auditoria(id).certificacao, undefined);
        assert.equal(auditoria(id).rows, 2);
    }
    assert.ok(!sqls.some((s) => s.emp === 'desligada' && /TGFCER|TSIPAR/.test(s.sql)), 'desligada não lê nada a mais');
    for (const id of ['ligada', 'gwligada', 'semtrava']) {
        const { ms, ...c } = auditoria(id).certificacao;
        assert.ok(Number.isInteger(ms));
        assert.deepEqual(c, { status: 'filtraria', codUsu: 7, versao: '4.36b145', tabelas: [{ tabela: 'TGFCAB', instancias: ['Empresa'] }] }, id);
        assert.doesNotMatch(JSON.stringify(auditoria(id).certificacao), /SEGREDO/);
        assert.equal(auditoria(id).outcome, 'ok');
        assert.ok(auditoria(id).ms < 4500);
    }
    assert.equal(auditoria('aplica').certificacao.status, 'filtrada');
    assert.deepEqual(auditoria('gwaplica').certificacao.tabelas, [{ tabela: 'TGFCAB', instancias: ['Empresa'] }]);
    assert.equal(auditoria('semregra').certificacao.status, 'sem-regra');
    assert.equal(auditoria('aplicaerro').certificacao.status, 'recusada'); assert.equal(auditoria('aplicaerro').outcome, 'recusa');
    assert.equal(auditoria('erro').certificacao.motivo, 'falha-na-leitura');
    assert.equal(auditoria('lento').certificacao.motivo, 'tempo-esgotado');
    assert.ok(auditoria('lento').ms < 4500, 'o tempo auditado é o da consulta, sem a observação');
    console.log('central-certificacao-gateway: ok');
} catch (e) { console.error(stderr.slice(-3000)); throw e; } finally {
    for (const c of abertos) await c.close().catch(() => {});
    gateway.kill(); erp.close(); erp.closeAllConnections?.(); await portal.close?.();
    rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
