// Consulta que passa do tempo: o Sankhya a recebe uma vez só, e o agente sabe o que fazer.
// Processo real do MCP (index.js) contra um Sankhya falso que conta cada consulta recebida.
// Uso: node tests/consulta-lenta.test.js [uma-vez|prazo|reserva|mensagem]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { falhaDeLogin } from '../core/login-block.js';
import { callOptionsFor } from '../core/tool-timeouts.js';

const RELAY = 'ActionButtonsSP.executeJava';
const DIRETO = 'DbExplorerSP.executeQuery';
let regra = {}; // serviço -> { espera, http, corpo }
let recebidas = [];
const linhas = { status: '1', responseBody: { fieldsMetadata: [{ name: 'X' }], rows: [[1]] } };
const doRelay = { status: '1', statusMessage: 'DM_MCP_RELAY_V1:' + JSON.stringify({ protocol: 1, operation: 'QUERY', ok: true, columns: ['X'], rows: [{ X: 1 }], rowCount: 1 }) };
const erp = createServer(async (req, res) => {
    for await (const _ of req); // consome o corpo
    const servico = new URL(req.url, 'http://x').searchParams.get('serviceName');
    if (servico !== 'MobileLoginSP.login') recebidas.push(servico);
    const r = regra[servico];
    const { espera = 0, http = 200, corpo } = (Array.isArray(r) ? r.shift() : r) ?? {};
    await new Promise((r) => setTimeout(r, espera));
    if (res.destroyed) return;
    res.writeHead(http, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(corpo ?? (servico === 'MobileLoginSP.login' ? { status: '1', responseBody: { jsessionid: { $: 'S1' } } } : servico === RELAY ? doRelay : linhas)));
});
erp.listen(0, '127.0.0.1');
await new Promise((r) => erp.once('listening', r));
const raiz = mkdtempSync(path.join(tmpdir(), 'consulta-lenta-'));

let n = 0;
async function consultar(r, extra = {}) {
    regra = r; recebidas = [];
    const id = ++n;
    const client = new Client({ name: 'consulta-lenta', version: '1' });
    await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], stderr: 'pipe', env: {
        ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'teste',
        SANKHYA_BASE_URL: `http://127.0.0.1:${erp.address().port}`, SANKHYA_MGE_USER: 'SERVICO', SANKHYA_MGE_PASS: 'ficticia', SANKHYA_DB_TYPE: 'oracle',
        SANKHYA_COOKIES_PATH: path.join(raiz, `${id}.json`), SANKHYA_LOG_PATH: path.join(raiz, `${id}.log`), SANKHYA_LOGIN_PARADA_DIR: path.join(raiz, `p${id}`),
        SANKHYA_RELAY_ACTION_ID: '99', SANKHYA_HTTP_TIMEOUT_MS: '1000', SANKHYA_QUERY_TIMEOUT_MS: '', SANKHYA_QUERY_STRATEGY: '', ...extra } }));
    try {
        const t0 = Date.now();
        const res = await client.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT X FROM T' } });
        return { ...res, ms: Date.now() - t0, texto: res.content.map((c) => c.text ?? '').join('\n') };
    } finally { await client.close(); }
}
const SO_DIRETO = { SANKHYA_RELAY_ACTION_ID: '' };

const grupos = {
    async 'uma-vez'() {
        let r = await consultar({ [RELAY]: { espera: 6000 } });
        assert.equal(r.isError, true);
        assert.deepEqual(recebidas, [RELAY], 'tempo esgotado no caminho principal não vai para a reserva');
        for (const http of [408, 504, 524]) {
            r = await consultar({ [RELAY]: { http, corpo: {} } });
            assert.equal(r.isError, true);
            assert.deepEqual(recebidas, [RELAY], `HTTP ${http}: o ERP também já recebeu`);
        }
        await consultar({ [DIRETO]: { espera: 6000 } }, SO_DIRETO);
        assert.deepEqual(recebidas, [DIRETO], 'sem caminho principal também é uma vez');
    },
    async prazo() {
        // 1,4 s: passa do limite de uma chamada (1 s) e cabe no prazo da consulta (2 s)
        for (const [servico, extra] of [[RELAY, {}], [DIRETO, SO_DIRETO], [RELAY, { SANKHYA_QUERY_STRATEGY: 'relay' }]]) {
            const r = await consultar({ [servico]: { espera: 1400 } }, extra);
            assert.ok(!r.isError, r.texto);
            assert.deepEqual(recebidas, [servico]);
        }
        // a reserva usa só o tempo que sobrou
        const r = await consultar({ [RELAY]: { espera: 900, http: 500, corpo: {} }, [DIRETO]: { espera: 6000 } });
        assert.equal(r.isError, true);
        assert.ok(r.ms < 2900, `os dois caminhos juntos respeitam o prazo: ${r.ms} ms`);
        assert.match(r.texto, /Não repita a mesma consulta/);
        // login lento não gasta o prazo da consulta: nem o primeiro, nem o refeito porque a sessão venceu
        const venceu = { corpo: { status: '3', statusMessage: 'Não autorizado.' } };
        for (const regras of [
            { 'MobileLoginSP.login': { espera: 900 }, [RELAY]: { espera: 600, http: 500, corpo: {} }, [DIRETO]: { espera: 1000 } },
            { 'MobileLoginSP.login': [{}, { espera: 900 }], [RELAY]: [venceu, { espera: 600, http: 500, corpo: {} }], [DIRETO]: { espera: 1000 } },
        ]) {
            const ok = await consultar(regras);
            assert.ok(!ok.isError, ok.texto);
            assert.equal(recebidas.at(-1), DIRETO);
        }
        // quase sem tempo, a reserva não é acionada: a consulta seria cortada logo depois de chegar ao ERP
        assert.equal((await consultar({ [RELAY]: { espera: 700, http: 500, corpo: {} } }, { SANKHYA_QUERY_TIMEOUT_MS: '1000' })).isError, true);
        assert.deepEqual(recebidas, [RELAY]);
        // o gateway espera o pior caso (dois logins de 20 s e a consulta de 40 s): a pessoa recebe esta mensagem, e não um corte cru
        assert.ok(callOptionsFor('mge_dbexplorer_query').timeout > 80000);
    },
    async reserva() {
        for (const falha of [{ http: 500, corpo: {} }, { corpo: { status: '0', statusMessage: 'sem permissão no botão' } }]) {
            const r = await consultar({ [RELAY]: falha });
            assert.ok(!r.isError, r.texto);
            assert.deepEqual(recebidas, [RELAY, DIRETO]);
            assert.equal(JSON.parse(r.content[0].text).__fallbackFrom, 'relay');
        }
    },
    async mensagem() {
        for (const [regras, extra] of [[{ [RELAY]: { espera: 6000 } }, {}], [{ [DIRETO]: { espera: 6000 } }, SO_DIRETO]]) {
            const r = await consultar(regras, extra);
            assert.match(r.texto, /não respondeu a esta consulta em 2 s/);
            assert.match(r.texto, /ainda pode estar rodando/);
            assert.match(r.texto, /Não repita a mesma consulta: filtre por período/);
            assert.equal(falhaDeLogin(r), false, 'não trava a sessão do agente');
        }
        // login lento: nenhuma consulta saiu, então a mensagem não pode culpar a consulta
        const r = await consultar({ 'MobileLoginSP.login': { espera: 6000 } });
        assert.equal(r.isError, true);
        assert.deepEqual(recebidas, []);
        assert.doesNotMatch(r.texto, /esta consulta/);
    },
};

const pedidos = process.argv.slice(2);
let falhas = 0;
for (const g of pedidos.length ? pedidos : Object.keys(grupos)) {
    assert.ok(grupos[g], `grupo desconhecido: ${g}`);
    try { await grupos[g](); console.log(`consulta-lenta ${g}: OK`); }
    catch (e) { falhas++; console.error(`consulta-lenta ${g}: FALHOU ${e.message}`); }
}
erp.closeAllConnections(); erp.close();
rmSync(raiz, { recursive: true, force: true });
process.exit(falhas ? 1 : 0);
