// Gateway HTTP ponta a ponta, autenticado só pelo portal (portal falso).
// Cobre: recusa de token ausente/fixo/inválido/divergente; leitura x escrita
// pela concessão; isolamento de pool; ativador por cliente; roteamento
// multi-cliente sem ?profile; sessão presa ao token; conector local.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { rmSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';

const READER = 'smcp_leitor-gateway-test-only';
const WRITER = 'smcp_escritor-gateway-test-only';
const portal = await startFakePortal({
    clients: {
        social: { name: 'Social', environment: 'producao', baseUrl: 'http://127.0.0.1:9/mge', databaseType: 'oracle',
            activator: { actionId: '11', moduleId: '99', masterEntity: 'DMEXE', cluster: true, enabled: true, expectedNodes: ['S1', 'S2'] } },
        mota: { name: 'Mota', environment: 'producao', baseUrl: 'http://127.0.0.1:9/mge', databaseType: 'sqlserver',
            activator: { actionId: '22', moduleId: '199', masterEntity: 'ModuloAdicional', cluster: false, enabled: true, expectedNodes: ['R1'] } },
    },
    tokens: { [READER]: { social: 'read', mota: 'read' }, [WRITER]: { social: 'write' } },
});
const dir = mkdtempSync(path.join(tmpdir(), 'gateway-portal-'));
const portProbe = createServer();
portProbe.listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const port = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));
const base = `http://127.0.0.1:${port}/mcp`;
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
        SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(port) } });
let stderr = '';
gateway.stderr.on('data', chunk => { stderr += chunk; });
const clients = [];
async function connect(token, profile, extraHeaders = {}) {
    const client = new Client({ name: 'gateway-permissions-test', version: '1' });
    clients.push(client);
    const url = new URL(base);
    if (profile) url.searchParams.set('profile', profile);
    await client.connect(new StreamableHTTPClientTransport(url,
        { requestInit: { headers: { Authorization: `Bearer ${token}`, ...extraHeaders } } }));
    return client;
}
const textOf = result => result.content.map(item => item.text || '').join('\n');
const eventArgs = { nomeInstancia: 'ItemNota', descricao: '[TESTE LOCAL] cache de permissões', tipo: 'RJ', ativo: false,
    configXml: '<eventConfig><javaCall codModulo="42" className="br.exemplo.TravaItem"/></eventConfig>', confirm: false };
async function verify(client, writable) {
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert.equal(tools.includes('mge_dd_criar_evento'), writable);
    const result = await client.callTool({ name: 'mge_dd_criar_evento', arguments: eventArgs });
    if (writable) {
        assert.ok(!result.isError, JSON.stringify(result));
        assert.equal(JSON.parse(result.content[0].text).dryRun, true);
    } else {
        assert.equal(result.isError, true);
        assert.match(textOf(result), /somente leitura/);
    }
}
const initialize = (headers, query = '') => fetch(base + query, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
try {
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Gateway startup timeout: ' + stderr)), 10000);
        gateway.once('exit', code => { clearTimeout(timer); reject(new Error('Gateway exited: ' + code + stderr)); });
        gateway.stderr.on('data', () => {
            if (stderr.includes('gateway rodando')) { clearTimeout(timer); resolve(); }
        });
    });

    // ── Autenticação: só token do portal ──
    for (const [headers, why] of [
        [{}, 'sem token'],
        [{ Authorization: 'Bearer token-fixo-do-servidor-antigo' }, 'token fixo do servidor (descontinuado)'],
        [{ Authorization: `Bearer ${READER}`, 'X-Sankhya-Agent-Token': WRITER }, 'dois tokens diferentes'],
    ]) {
        const r = await initialize(headers);
        assert.equal(r.status, 401, why);
        assert.match(r.headers.get('www-authenticate') || '', /^Bearer/, why);
    }
    const revoked = await initialize({ Authorization: 'Bearer smcp_revogado-ou-inexistente' });
    assert.equal(revoked.status, 401, 'token recusado pelo portal');
    assert.match((await revoked.json()).message, /token de agente inválido/);
    const noGrant = await initialize({ Authorization: `Bearer ${WRITER}` }, '?profile=mota');
    assert.equal(noGrant.status, 403, 'cliente sem concessão');

    // ── Leitura x escrita pela concessão, com pool separado ──
    const read = await connect(READER, 'social');
    await verify(read, false);
    const write = await connect(WRITER, 'social');
    await verify(write, true);
    await verify(read, false); // A sessão de leitura não ganha escrita por outra sessão.
    await verify(await connect(READER, 'social'), false); // Nem herda o processo de escrita.

    // Transição: configuração antiga (token do portal no X-Sankhya-Agent-Token,
    // qualquer coisa no Bearer) continua entrando como o token do header.
    await verify(await connect('token-fixo-do-servidor-antigo', 'social', { 'X-Sankhya-Agent-Token': WRITER }), true);

    // ── Ativador por cliente, vindo do cadastro no portal ──
    const localStatus = async client => {
        const result = await client.callTool({ name: 'mge_modulo_status_ativador', arguments: {} });
        assert.ok(!result.isError, JSON.stringify(result));
        return JSON.parse(result.content[0].text);
    };
    const social = await localStatus(read);
    assert.equal(social.perfil, 'social');
    assert.equal(social.actionId, 11);
    assert.deepEqual(social.expectedNodes, ['S1', 'S2']);
    const mota = await localStatus(await connect(READER, 'mota'));
    assert.equal(mota.perfil, 'mota');
    assert.equal(mota.actionId, 22);
    assert.deepEqual(mota.expectedNodes, ['R1']);
    assert.equal((await localStatus(read)).actionId, 11, 'outro cliente não substitui a configuração da Social');
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.processos, 3); // Social leitura/escrita e Mota leitura.
    assert.equal(health.upstreams, undefined, '/health não expõe IDs de cliente');
    assert.doesNotMatch(JSON.stringify(health), /social|mota|portal:/i);

    // ── Multi-cliente: token de agente sem ?profile ──
    const multi = await connect(WRITER);
    const multiTools = (await multi.listTools()).tools;
    assert.ok(multiTools.some(t => t.name === 'sankhya_listar_clientes'));
    assert.ok(multiTools.find(t => t.name === 'mge_dd_criar_evento').inputSchema.required.includes('cliente'));
    const listed = await multi.callTool({ name: 'sankhya_listar_clientes', arguments: {} });
    assert.match(textOf(listed), /Social/);
    assert.doesNotMatch(textOf(listed), /Mota/, 'lista só o que o token enxerga');
    const selected = await multi.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente: 'Social' } });
    assert.ok(!selected.isError, textOf(selected));
    const wrongTarget = await multi.callTool({ name: 'mge_dd_criar_evento', arguments: { ...eventArgs, cliente: 'Mota' } });
    assert.equal(wrongTarget.isError, true);
    assert.match(textOf(wrongTarget), /BLOQUEADO/);
    const okTarget = await multi.callTool({ name: 'mge_dd_criar_evento', arguments: { ...eventArgs, cliente: 'Social' } });
    assert.ok(!okTarget.isError, textOf(okTarget));
    assert.equal(JSON.parse(okTarget.content[0].text).dryRun, true);

    // ── Upload de JAR por link de uso único (multi-cliente) ──
    const jar = Buffer.from('PK\x03\x04 jar sintético do gateway');
    const jarSha = createHash('sha256').update(jar).digest('hex');
    const jarClasses = ['br.exemplo.Botao'];
    const prepTool = multiTools.find(t => t.name === 'mge_modulo_preparar_upload_jar');
    assert.ok(prepTool?.inputSchema.required.includes('cliente'), 'preparo exige o cliente no multi');
    assert.ok(multiTools.find(t => t.name === 'mge_modulo_upload_jar').inputSchema.properties.uploadId);
    const prepArgs = { cliente: 'Social', codModulo: 42, codJar: 1, nomeArquivo: 'modulo.jar', sha256Esperado: jarSha };
    const prepWrong = await multi.callTool({ name: 'mge_modulo_preparar_upload_jar', arguments: { ...prepArgs, cliente: 'Mota' } });
    assert.equal(prepWrong.isError, true);
    const prep = await multi.callTool({ name: 'mge_modulo_preparar_upload_jar', arguments: prepArgs });
    assert.ok(!prep.isError, textOf(prep));
    const link = textOf(prep).match(/"(http:\/\/[^"]+\/upload\/jar\/[^"]+)"/)[1];
    const uploadId = textOf(prep).match(/uploadId: (jarup_[a-f0-9]+)/)[1];
    const uploadArgs = { cliente: 'Social', uploadId, codModulo: 42, codJar: 1, sha256Esperado: jarSha, classesEsperadas: jarClasses };
    const early = await multi.callTool({ name: 'mge_modulo_upload_jar', arguments: uploadArgs });
    assert.match(textOf(early), /ainda não foi enviado/);
    const put = await fetch(link, { method: 'PUT', body: jar, headers: { 'Content-Type': 'application/java-archive' } });
    assert.equal(put.status, 200, await put.clone().text());
    assert.equal((await put.json()).sha256, jarSha);
    assert.equal((await fetch(link, { method: 'PUT', body: jar })).status, 404, 'link de uso único');
    const otherSession = await connect(WRITER);
    await otherSession.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente: 'Social' } });
    const stolen = await otherSession.callTool({ name: 'mge_modulo_upload_jar', arguments: uploadArgs });
    assert.match(textOf(stolen), /outra sessão/, 'uploadId não vale em outra sessão');
    const dryUpload = await multi.callTool({ name: 'mge_modulo_upload_jar', arguments: uploadArgs });
    assert.ok(!dryUpload.isError, textOf(dryUpload));
    const dryJar = JSON.parse(dryUpload.content[0].text);
    assert.equal(dryJar.dryRun, true);
    assert.equal(dryJar.wouldSend.bytes, jar.length);
    assert.equal(dryJar.wouldSend.sha256, jarSha);
    assert.equal(dryJar.wouldSend.nomeArquivo, 'modulo.jar');
    assert.deepEqual(dryJar.wouldSend.ativacaoGerenciada.classesEsperadas, jarClasses);
    // Hash divergente: link consumido, nada guardado.
    const prep2 = await multi.callTool({ name: 'mge_modulo_preparar_upload_jar', arguments: { ...prepArgs, codJar: 2 } });
    const link2 = textOf(prep2).match(/"(http:\/\/[^"]+\/upload\/jar\/[^"]+)"/)[1];
    assert.equal((await fetch(link2, { method: 'PUT', body: Buffer.from('outro') })).status, 422);
    // Token só de leitura não recebe a ferramenta de preparo.
    assert.ok(!(await read.listTools()).tools.some(t => t.name === 'mge_modulo_preparar_upload_jar'));

    // ── Sessão presa ao token que a abriu ──
    const opened = await initialize({ Authorization: `Bearer ${READER}` });
    assert.equal(opened.status, 200);
    const sid = opened.headers.get('mcp-session-id');
    await opened.text();
    const hijack = await fetch(base, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${WRITER}`, 'Mcp-Session-Id': sid },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
    assert.equal(hijack.status, 404, 'outro token não reutiliza a sessão');

    // ── Conector local → gateway → dry-run gerenciado (cliente fixo) ──
    const bytes = Buffer.from('synthetic-dry-run-jar');
    const file = path.join(dir, 'local.jar'); writeFileSync(file, bytes);
    const bridge = spawn(process.execPath, ['-e', readFileSync(new URL('../agent-env-bridge.cjs', import.meta.url), 'utf8'), 'social'], {
        env: { ...process.env, SNK_GATEWAY_URL: base, SNK_AGENT_TOKEN: WRITER },
        stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = createInterface({ input: bridge.stdout });
    const iterator = lines[Symbol.asyncIterator](); let id = 0;
    async function rpc(method, params) {
        bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
        return JSON.parse((await iterator.next()).value);
    }
    try {
        assert.ok(!(await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'bridge-test', version: '1' } })).error);
        bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        const tools = await rpc('tools/list', {});
        assert.ok(tools.result.tools.find(t => t.name === 'mge_modulo_upload_jar_local').inputSchema.properties.classesEsperadas);
        const classesEsperadas = ['br.exemplo.Botao', 'br.exemplo.Evento'];
        const reply = await rpc('tools/call', { name: 'mge_modulo_upload_jar_local', arguments: {
            caminhoArquivoCliente: file, codModulo: 42, codJar: 1, sha256Esperado: createHash('sha256').update(bytes).digest('hex'), classesEsperadas, confirm: false } });
        assert.ok(!reply.error && !reply.result.isError, JSON.stringify(reply));
        const dry = JSON.parse(reply.result.content[0].text);
        assert.equal(dry.dryRun, true);
        assert.deepEqual(dry.wouldSend.ativacaoGerenciada.classesEsperadas, classesEsperadas);
        assert.equal(dry.wouldSend.bytes, bytes.length);
    } finally { bridge.kill(); lines.close(); }
} finally {
    for (const client of clients) await client.close().catch(() => {});
    if (gateway.exitCode === null) {
        const exited = once(gateway, 'exit');
        gateway.kill('SIGTERM');
        await exited;
    }
    await portal.close();
    rmSync(dir, { recursive: true, force: true });
    // Diretórios de cache criados pelo resolve para os tokens de teste.
    for (const token of [READER, WRITER]) for (const [clientId, access] of [['social', 'read'], ['social', 'write'], ['mota', 'read']]) {
        const hash = createHash('sha256').update(`${token}\0${clientId}\0${access}`).digest('hex');
        rmSync(path.join(homedir(), '.cache', 'sankhya-agent-env', hash), { recursive: true, force: true });
    }
}
console.log('OK: só token do portal (401 sem token/fixo/inválido/divergente, 403 sem concessão); leitura x escrita pela concessão sem herança de pool; ativador por cliente; multi-cliente bloqueia alvo divergente; sessão presa ao token; conector local até o dry-run.');
