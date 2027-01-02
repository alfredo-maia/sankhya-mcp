// Permissão da pessoa com o gateway HTTP real (docs/specs/221-permissao-dados-pessoais.md, AC-04 e AC-05): sessão
// aberta, portal fora do ar e auditoria. Portal e ERP simulados.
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

const FONE = '62991230496'; const CPF = '529.982.247-25';
const erp = http.createServer((req, res) => {
    let corpo = ''; req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (/MobileLoginSP\.login/.test(req.url)) return res.end(JSON.stringify({ status: '1', responseBody: { jsessionid: { $: 'S1' } } }));
        if (/= 888/.test(corpo)) return res.writeHead(500).end(JSON.stringify({ status: '0', statusMessage: `ORA-20101: CPF ${CPF} recusado` }));
        return res.end(JSON.stringify({ status: '1', responseBody: { fieldsMetadata: [{ name: 'NOMEPARC' }, { name: / CONTATO /.test(corpo) ? 'CONTATO' : 'TELEFONE' }], rows: [['ANA FICTICIA', FONE]] } }));
    });
});
erp.listen(0, '127.0.0.1'); await once(erp, 'listening');
const TOKEN = 'smcp_permissao-gateway-test-only'; const LIGADA = { dadosPessoais: true, folha: false };
const cli = (id) => ({ name: id, environment: 'producao', baseUrl: `http://127.0.0.1:${erp.address().port}/${id}`, databaseType: 'oracle', features: { security: { mascararDados: true } } });
const estado = { clients: { a: cli('a'), b: cli('b') }, tokens: { [TOKEN]: { a: 'read', b: 'read' } }, permissaoDados: { a: LIGADA } };
const portal = await startFakePortal(estado);
const dir = mkdtempSync(path.join(tmpdir(), 'perm-gw-'));
const livre = http.createServer().listen(0, '127.0.0.1'); await once(livre, 'listening');
const porta = livre.address().port; await new Promise((r) => livre.close(r));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, HOME: dir, IDENTITY_RECHECK_MS: '0', INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(porta), SANKHYA_GATEWAY_CONFIG: path.join(dir, 'nao-existe.json') } });
let stderr = ''; gateway.stderr.on('data', (c) => { stderr += c; });
const abertos = [];
const ate = async (cond, ms, msg) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) assert.fail(msg); await new Promise((r) => setTimeout(r, 50)); } };
try {
    await ate(() => stderr.includes('gateway rodando'), 10000, 'gateway não subiu');
    const conectar = async (id) => {
        const c = new Client({ name: 'perm', version: '1' }); abertos.push(c);
        const url = new URL(`http://127.0.0.1:${porta}/mcp`); if (id) url.searchParams.set('profile', id);
        await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
        return c;
    };
    const ler = async (c, q = 'SELECT NOMEPARC, TELEFONE FROM TGFPAR') => (await c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: q } })).content.map((x) => x.text).join('\n');
    const escolher = (c, cliente) => c.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente } });
    const unico = await conectar('a'); const varios = await conectar(); await escolher(varios, 'a');
    for (const [nome, c] of [['cliente fixo', unico], ['vários clientes', varios]]) {
        const ve = async (sim, quando) => { const t = await ler(c); assert.match(t, /ANA FICTICIA/, `${nome}: ${quando}`); assert.equal(t.includes(FONE), sim, `${nome}: ${quando}`); };
        await ve(true, 'ligada');
        // a permissão é retirada e o portal cai antes de avisar: a sessão segue, sem o dado
        estado.permissaoDados = {}; estado.foraDoAr = true; await ve(false, 'portal fora do ar');
        assert.match(await ler(c, 'SELECT NOMEPARC, TELEFONE CONTATO FROM TGFPAR'), /RECUSADO/, `${nome}: apelido com o portal fora do ar`);
        estado.foraDoAr = false; await ve(false, 'portal voltou, retirada');
        estado.permissaoDados = { a: LIGADA }; await ve(true, 'ligada de novo');
        // duas chamadas juntas: a primeira perguntou antes da retirada, e a resposta dela chega por último
        const perguntas = () => portal.calls.filter((x) => x.path === '/internal/check').length; const n = perguntas();
        estado.checkDelayMs = 700; const atrasada = ler(c); await ate(() => perguntas() > n, 5000, 'não perguntou');
        estado.checkDelayMs = 0; estado.permissaoDados = {}; await ve(false, 'retirada, resposta nova');
        assert.ok(!(await atrasada).includes(FONE), `${nome}: a resposta atrasada não devolve a permissão`);
        estado.permissaoDados = { a: LIGADA }; await ve(true, 'ligada depois da atrasada');
        estado.foraDoAr = true; await ve(false, 'só o portal caiu'); estado.foraDoAr = false; await ve(true, 'portal voltou, ainda ligada');
    }
    // a permissão é de um cliente: no outro, não vale
    await escolher(varios, 'b'); assert.doesNotMatch(await ler(varios), new RegExp(FONE));
    await escolher(varios, 'a'); assert.match(await ler(varios), new RegExp(FONE));
    // auditoria: o que foi liberado fica registrado, também com apelido; o que saiu escondido, não
    assert.match(await ler(unico, 'SELECT NOMEPARC, TELEFONE CONTATO FROM TGFPAR WHERE CODPARC = 777'), new RegExp(FONE));
    await escolher(varios, 'b'); await ler(varios, 'SELECT NOMEPARC, TELEFONE FROM TGFPAR WHERE CODPARC = 777');
    const registros = () => portal.calls.filter((c) => c.path === '/internal/tool-call' && /= 777/.test(c.dto.args?.sql ?? '')).map((c) => c.dto);
    await ate(() => registros().length >= 2, 6000, 'não registrou');
    assert.deepEqual(registros().map((r) => [r.clientId, r.dadosPessoais?.liberado === true]).sort(), [['a', true], ['b', false]]);
    assert.doesNotMatch(JSON.stringify(registros().map((r) => r.dadosPessoais)), /6299|ANA/);
    // o erro do ERP também pode trazer o dado: registrado antes de sair, e sem o valor na auditoria
    const COM_ERRO = 'SELECT NOMEPARC FROM TGFPAR WHERE CODPARC = 888'; assert.ok((await ler(unico, COM_ERRO)).includes(CPF)); assert.ok(!(await ler(varios, COM_ERRO)).includes(CPF));
    const erros = () => portal.calls.filter((c) => c.path === '/internal/tool-call' && /= 888/.test(c.dto.args?.sql ?? '')).map((c) => c.dto); await ate(() => erros().length >= 2, 6000, 'não registrou o erro');
    assert.deepEqual(erros().map((r) => [r.clientId, r.outcome, r.dadosPessoais?.liberado === true]).sort(), [['a', 'erro', true], ['b', 'erro', false]]); assert.doesNotMatch(JSON.stringify(erros()), /529\.982/);
    // sem o registro, o dado liberado não sai; o que não depende da permissão segue
    for (const falha of ['erro', 'rede']) {
        estado.registroFalha = falha; const r = await ler(unico); assert.match(r, /auditoria falhou/, falha); assert.ok(!r.includes(FONE), falha);
        const e = await ler(unico, COM_ERRO); assert.match(e, /auditoria falhou/, `${falha}: erro do ERP com CPF`); assert.ok(!e.includes(CPF), falha);
        assert.match(await ler(varios), /ANA FICTICIA/, `${falha}: sem a permissão, a auditoria não derruba a chamada`);
    }
    estado.registroFalha = null; assert.ok((await ler(unico)).includes(FONE), 'auditoria voltou');
    console.log('permissao-gateway: ok');
} catch (e) { console.error(stderr.slice(-3000)); throw e; } finally {
    for (const c of abertos) await c.close().catch(() => {});
    gateway.kill('SIGKILL'); await portal.close?.(); erp.closeAllConnections?.(); erp.close(); rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
