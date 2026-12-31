// Máscara e bloqueio por empresa (#194) ponta a ponta: gateway HTTP real, portal e ERP simulados.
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

const enviados = [];
// cadastros do ERP que guardam senha, e a coluna em que ela fica
const COM_SENHA = { TSIUSU: 'INTERNO', TSICDI: 'INTERNO', TSISMTP: 'SENHASMTP', TSICTA: 'SENCLIPIX', TGFEMP: 'TOKENNFSE', TSIPAR: 'TEXTO', AD_CONF: 'CLIENTSECRET' };
const SENHA = 'senha-ficticia-1';
const erp = http.createServer((req, res) => {
    let corpo = ''; req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (/MobileLoginSP\.login/.test(req.url)) return res.end(JSON.stringify({ status: '1', responseBody: { jsessionid: { $: 'S1' } } }));
        enviados.push(corpo);
        const tabela = Object.keys(COM_SENHA).find((n) => corpo.includes(n));
        if (tabela) return res.end(JSON.stringify({ status: '1', responseBody: { fieldsMetadata: [{ name: tabela === 'TSIPAR' ? 'CHAVE' : 'NOMEUSU' }, { name: / AS X /.test(corpo) ? 'X' : COM_SENHA[tabela] }], rows: [['FTPSENHA', SENHA]] } }));
        return res.end(JSON.stringify({ status: '1', responseBody: { fieldsMetadata: [{ name: 'NOMEPARC' }, { name: 'CGC_CPF' }, { name: 'CODCID10' }], rows: [['ANA FICTICIA', '52998224725', 'F32']] } }));
    });
});
erp.listen(0, '127.0.0.1'); await once(erp, 'listening');
const cli = (id, features) => ({ name: id, environment: 'producao', baseUrl: `http://127.0.0.1:${erp.address().port}/${id}`, databaseType: 'oracle', ...(features ? { features } : {}) });
const TOKEN = 'smcp_lgpd-protecao-test-only';
const opcoes = { nada: {}, mascara: { mascararDados: true }, bloqueio: { bloquearSensiveis: true }, ambas: { mascararDados: true, bloquearSensiveis: true, dadosPessoais: 'observar' },
    senhas: { protegerSegredos: false }, senhasmasc: { protegerSegredos: false, mascararDados: true } };
const ids = Object.keys(opcoes);
const portal = await startFakePortal({ clients: Object.fromEntries(ids.map((id) => [id, cli(id, { security: opcoes[id] })])), tokens: { [TOKEN]: Object.fromEntries(ids.map((id) => [id, 'write'])) } });
const dir = mkdtempSync(path.join(tmpdir(), 'lgpd-prot-gw-'));
const livre = http.createServer().listen(0, '127.0.0.1'); await once(livre, 'listening');
const porta = livre.address().port; await new Promise((r) => livre.close(r));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, HOME: dir, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(porta), SANKHYA_GATEWAY_CONFIG: path.join(dir, 'nao-existe.json') } });
let stderr = ''; gateway.stderr.on('data', (c) => { stderr += c; });
const abertos = [];
const ate = async (cond, ms, msg) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) assert.fail(msg); await new Promise((r) => setTimeout(r, 50)); } };
try {
    await ate(() => stderr.includes('gateway rodando'), 10000, 'gateway não subiu');
    const conectar = async (id) => {
        const c = new Client({ name: 'lgpd-prot', version: '1' }); abertos.push(c);
        const url = new URL(`http://127.0.0.1:${porta}/mcp`); if (id) url.searchParams.set('profile', id);
        await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
        return c;
    };
    const sql = async (c, q) => { const r = await c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: q } }); return { erro: r.isError === true, t: r.content.map((x) => x.text).join('\n') }; };
    const TUDO = 'SELECT * FROM TGFPAR';
    // cada opção sozinha, nenhuma e as duas
    const espera = { nada: [1, 1], mascara: [0, 1], bloqueio: [1, 0], ambas: [0, 0], senhas: [1, 1], senhasmasc: [0, 1] };
    for (const [id, [cpf, cid]] of Object.entries(espera)) {
        const c = await conectar(id); const r = await sql(c, TUDO);
        assert.match(r.t, /ANA FICTICIA/, id); assert.equal(r.t.includes('52998224725'), !!cpf, id); assert.equal(r.t.includes('F32'), !!cid, id);
        assert.equal(r.t.includes('[protegido]'), !cpf); assert.equal(r.t.includes('[bloqueado]'), !cid);
        const antes = enviados.length;
        assert.equal((await sql(c, "SELECT NOMEPARC || ' -- ' A, CGC_CPF X FROM TGFPAR")).erro, !cpf, id); assert.equal((await sql(c, 'SELECT CODCID10 FROM TGFPAR')).erro, !cid, id);
        assert.equal(enviados.length - antes, cpf + cid, `${id}: recusa não chega ao ERP`);
        // senha: escondida em todos os cadastros, salvo na empresa que desligou
        const livre = opcoes[id].protegerSegredos === false;
        for (const [tabela, campo] of Object.entries(COM_SENHA)) {
            const caso = `${id} ${tabela}`; const n0 = enviados.length;
            const u = await sql(c, `SELECT * FROM ${tabela}`); assert.match(u.t, /FTPSENHA/, caso); assert.equal(u.t.includes(SENHA), livre, caso); assert.equal(u.t.includes('[protegido]'), !livre, caso);
            const x = await sql(c, `SELECT ${campo} AS X FROM ${tabela}`);
            assert.equal(x.t.includes(SENHA), livre, caso); assert.equal(x.erro, !livre, caso); assert.equal(enviados.length - n0, livre ? 2 : 1, `${caso}: recusa não chega ao ERP`);
        }
        const n = enviados.length;
        const g = await c.callTool({ name: 'mge_dmexe', arguments: { plsql: "BEGIN UPDATE TGFPAR SET EMAIL='[protegido]'; END;", confirm: true } });
        assert.match(JSON.stringify(g), /Nada foi enviado/, id); assert.equal(enviados.length, n, 'a máscara nunca é gravada');
    }
    // várias empresas na mesma sessão: vale a proteção da empresa selecionada
    const m = await conectar();
    for (const [id, mascara] of [['nada', false], ['ambas', true], ['nada', false]]) {
        await m.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente: id } });
        assert.equal((await sql(m, TUDO)).t.includes('52998224725'), !mascara, id);
    }
    for (const [id, livre] of [['senhas', true], ['nada', false], ['senhas', true]]) {
        await m.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente: id } });
        assert.equal((await sql(m, 'SELECT * FROM TSIUSU')).t.includes(SENHA), livre, id);
    }
    // a medição conta depois da proteção
    const med = () => portal.calls.find((c) => c.path === '/internal/tool-call' && c.dto.clientId === 'ambas' && c.dto.dadosPessoais)?.dto.dadosPessoais;
    await ate(med, 6000, 'não mediu'); assert.deepEqual(med(), { comuns: { NOME: 1 }, sensiveis: {} });
    console.log('lgpd-protecao-gateway: ok');
} catch (e) { console.error(stderr.slice(-3000)); throw e; } finally {
    for (const c of abertos) await c.close().catch(() => {});
    gateway.kill('SIGKILL'); await portal.close?.(); erp.closeAllConnections?.(); erp.close(); rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
