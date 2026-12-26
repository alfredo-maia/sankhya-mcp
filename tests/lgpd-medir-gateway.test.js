// Medição de dados pessoais (#187) ponta a ponta: gateway HTTP real, portal e ERP simulados.
// A resposta é idêntica com e sem a opção; só a auditoria ganha a contagem, sem nenhum valor.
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

const erp = http.createServer((req, res) => {
    let corpo = ''; req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (/MobileLoginSP\.login/.test(req.url)) return res.end(JSON.stringify({ status: '1', responseBody: { jsessionid: { $: 'S1' } } }));
        const emp = req.url.split('/')[1];
        const parc = /FROM TGFPAR/.test(JSON.parse(corpo || '{}').requestBody?.sql ?? '');
        const fim = (o) => (emp.startsWith('troca') && parc ? setTimeout(() => res.end(o), 700) : res.end(o));
        return fim(JSON.stringify({ status: '1', responseBody: parc
            ? { fieldsMetadata: [{ name: 'CODPARC' }, { name: 'NOMEPARC' }, { name: 'CGC_CPF' }], rows: [[1, 'ANA FICTICIA', '52998224725'], [2, 'RUI FICTICIO', null]] }
            : { fieldsMetadata: [{ name: 'X' }], rows: [] } }));
    });
});
erp.listen(0, '127.0.0.1'); await once(erp, 'listening');
const cli = (id, features) => ({ name: id, environment: 'producao', baseUrl: `http://127.0.0.1:${erp.address().port}/${id}`, databaseType: 'oracle', ...(features ? { features } : {}) });
const TOKEN = 'smcp_lgpd-medir-test-only';
const portal = await startFakePortal({ clients: { desligada: cli('desligada'), ligada: cli('ligada', { security: { dadosPessoais: 'observar' } }), trocaon: cli('trocaon', { security: { dadosPessoais: 'observar' } }), trocaoff: cli('trocaoff') }, tokens: { [TOKEN]: { desligada: 'read', ligada: 'read', trocaon: 'read', trocaoff: 'read' } } });
const dir = mkdtempSync(path.join(tmpdir(), 'lgpd-gateway-'));
const livre = http.createServer().listen(0, '127.0.0.1'); await once(livre, 'listening');
const porta = livre.address().port; await new Promise((r) => livre.close(r));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, HOME: dir, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(porta), SANKHYA_GATEWAY_CONFIG: path.join(dir, 'nao-existe.json') } });
let stderr = ''; gateway.stderr.on('data', (c) => { stderr += c; });
const abertos = [];
const ate = async (cond, ms, msg) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) assert.fail(msg); await new Promise((r) => setTimeout(r, 50)); } };
const auditoria = (id) => portal.calls.find((c) => c.path === '/internal/tool-call' && c.dto.clientId === id && c.dto.tool === 'mge_dbexplorer_query')?.dto;
try {
    await ate(() => stderr.includes('gateway rodando'), 10000, 'gateway não subiu');
    const resp = {};
    for (const id of ['desligada', 'ligada']) {
        const c = new Client({ name: 'lgpd-test', version: '1' }); abertos.push(c);
        const url = new URL(`http://127.0.0.1:${porta}/mcp`); url.searchParams.set('profile', id);
        await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
        resp[id] = await c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT CODPARC, NOMEPARC, CGC_CPF FROM TGFPAR' } });
    }
    assert.ok(!resp.desligada.isError, JSON.stringify(resp.desligada));
    assert.match(JSON.stringify(resp.ligada), /ANA FICTICIA/, 'observar não mascara');
    assert.deepEqual(resp.ligada, resp.desligada, 'resposta idêntica');
    await ate(() => auditoria('desligada') && auditoria('ligada'), 6000, 'chamada não auditada');
    assert.equal('dadosPessoais' in auditoria('desligada'), false);
    assert.deepEqual(auditoria('ligada').dadosPessoais, { comuns: { NOME: 2, CPF_CNPJ: 1 }, sensiveis: {} });
    assert.doesNotMatch(JSON.stringify(auditoria('ligada')), /FICTICI|52998224725/, 'nenhum valor na auditoria');
    // trocar de cliente durante a chamada: os números nunca entram na empresa errada
    const m = new Client({ name: 'lgpd-troca', version: '1' }); abertos.push(m);
    await m.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${porta}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    const sel = (cliente) => m.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente } });
    for (const [de, para] of [['trocaoff', 'trocaon'], ['trocaon', 'trocaoff']]) {
        await sel(de);
        const feitas = () => portal.calls.filter((c) => c.path === '/internal/tool-call' && c.dto.tool === 'mge_dbexplorer_query').length;
        const antes = feitas();
        const voo = m.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT NOMEPARC FROM TGFPAR' } });
        await new Promise((r) => setTimeout(r, 300)); await sel(para); await voo;
        await ate(() => feitas() > antes, 5000, 'chamada da troca não auditada');
    }
    const trocadas = portal.calls.filter((c) => c.path === '/internal/tool-call' && /^troca/.test(c.dto.clientId ?? '') && c.dto.tool === 'mge_dbexplorer_query');
    assert.equal(trocadas.length, 2); assert.ok(trocadas.every((c) => !('dadosPessoais' in c.dto)), 'troca no meio: não mede');
    console.log('lgpd-medir-gateway: ok');
} catch (e) { console.error(stderr.slice(-3000)); throw e; } finally {
    for (const c of abertos) await c.close().catch(() => {});
    gateway.kill('SIGKILL'); await portal.close?.(); erp.closeAllConnections?.(); erp.close(); rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
