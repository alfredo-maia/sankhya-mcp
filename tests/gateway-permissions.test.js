import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { rmSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { agentProfiles, resolveAgentProfile } from '../agent-profiles.js';

const profileName = 'sankhya-social-producao-interno';
const profile = agentProfiles[profileName];
const otherProfile = 'sankhya-mota-producao';
const dir = mkdtempSync(path.join(tmpdir(), 'gateway-profiles-'));
const configFile = path.join(dir, 'activation.json');
writeFileSync(configFile, JSON.stringify({ profiles: {
    [profileName]: { enabled: true, baseUrl: profile.url, actionId: 11, activatorModuleId: 99,
        masterEntity: 'DMEXE', cluster: true, expectedNodes: ['S1', 'S2'] },
    [otherProfile]: { enabled: true, baseUrl: agentProfiles[otherProfile].url, actionId: 22, activatorModuleId: 199,
        masterEntity: 'ModuloAdicional', cluster: false, expectedNodes: ['R1'] }
} }));
const leader = '605a370b-ac7f-41a5-90e2-cdecf8fc1d61';
const qa = '934765bd-eacc-4560-b4cf-ed97b62aed9e';
const token = 'gateway-permissions-test-only';
const cacheDirs = new Set();
function headers(agent, requested, name) {
    const selected = agentProfiles[name];
    const values = { Authorization: `Bearer ${token}`, 'X-Sankhya-Agent': agent,
        'X-Sankhya-Url': selected.url, 'X-Sankhya-User': selected.user,
        'X-Sankhya-Password': Buffer.from('gateway-permissions-test-only').toString('base64'),
        'X-Sankhya-Allow-Write': requested };
    const access = resolveAgentProfile({ query: { profile: name }, header: key => values[key] });
    cacheDirs.add(path.dirname(access.env.SANKHYA_COOKIES_PATH));
    return values;
}
const portProbe = createServer();
portProbe.listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const port = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
        SANKHYA_HTTP_TOKEN: token, SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(port),
        SANKHYA_MODULE_ACTIVATION_CONFIG: configFile } });
let stderr = '';
gateway.stderr.on('data', chunk => { stderr += chunk; });
const clients = [];
async function connect(agent, requested, name = profileName) {
    const client = new Client({ name: 'gateway-permissions-test', version: '1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp?profile=${name}`),
        { requestInit: { headers: headers(agent, requested, name) } }));
    return client;
}
async function verify(client, writable) {
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert.equal(tools.includes('mge_dd_criar_evento'), writable);
    const result = await client.callTool({ name: 'mge_dd_criar_evento', arguments: {
        nomeInstancia: 'ItemNota', descricao: '[TESTE LOCAL] cache de permissões', tipo: 'RJ', ativo: false,
        configXml: '<eventConfig><javaCall codModulo="42" className="br.exemplo.TravaItem"/></eventConfig>', confirm: false } });
    if (writable) {
        assert.ok(!result.isError, JSON.stringify(result));
        assert.equal(JSON.parse(result.content[0].text).dryRun, true);
    } else {
        assert.equal(result.isError, true);
        assert.match(result.content.map(item => item.text || '').join('\n'), /somente leitura/);
    }
}
try {
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Gateway startup timeout: ' + stderr)), 10000);
        gateway.once('exit', code => { clearTimeout(timer); reject(new Error('Gateway exited: ' + code)); });
        gateway.stderr.on('data', () => {
            if (stderr.includes('gateway rodando')) { clearTimeout(timer); resolve(); }
        });
    });
    const read = await connect(leader, 'false');
    await verify(read, false);
    const write = await connect(leader, 'true');
    await verify(write, true);
    await verify(read, false); // A sessão antiga não ganha escrita por outra sessão.
    await verify(await connect(leader, 'false'), false); // Nem herda o processo de escrita.
    await verify(await connect(qa, 'true'), false); // A lista de produção continua valendo.
    const localStatus = async client => {
        const result = await client.callTool({ name: 'mge_modulo_status_ativador', arguments: {} });
        assert.ok(!result.isError, JSON.stringify(result));
        return JSON.parse(result.content[0].text);
    };
    const social = await localStatus(read);
    assert.equal(social.perfil, profileName);
    assert.equal(social.actionId, 11);
    assert.deepEqual(social.expectedNodes, ['S1', 'S2']);
    const rm = await localStatus(await connect(leader, 'false', otherProfile));
    assert.equal(rm.perfil, otherProfile);
    assert.equal(rm.actionId, 22);
    assert.deepEqual(rm.expectedNodes, ['R1']);
    assert.equal((await localStatus(read)).actionId, 11, 'outro cliente não substitui a configuração da Social');
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.upstreams.length, 4); // Social líder leitura/escrita + QA, e Mota leitura.
    // Caminho completo do arquivo no cliente: conector -> gateway -> dry-run gerenciado.
    // As credenciais são fictícias; qualquer tentativa de login seria um defeito.
    const bytes = Buffer.from('synthetic-dry-run-jar');
    const file = path.join(dir, 'local.jar'); writeFileSync(file, bytes);
    const bridge = spawn(process.execPath, ['-e', readFileSync(new URL('../agent-env-bridge.cjs', import.meta.url), 'utf8'), profileName], {
        env: { ...process.env, SNK_GATEWAY_URL: `http://127.0.0.1:${port}/mcp`, SNK_GATEWAY_TOKEN: token,
            SNK_AGENT_ID: leader, SNK_ALLOW_WRITE: 'true', SNK_SOCIAL_PRODUCAO_INTERNO_URL: profile.url,
            SNK_SOCIAL_PRODUCAO_INTERNO_USER: profile.user, SNK_SOCIAL_PRODUCAO_INTERNO_PASS: 'gateway-permissions-test-only' },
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
        const listed = await rpc('tools/list', {});
        assert.ok(listed.result.tools.find(t => t.name === 'mge_modulo_upload_jar_local').inputSchema.properties.classesEsperadas);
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
    for (const client of clients) await client.close();
    if (gateway.exitCode === null) {
        const exited = once(gateway, 'exit');
        gateway.kill('SIGTERM');
        await exited;
    }
    for (const dir of cacheDirs) rmSync(dir, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
}
console.log('OK: HTTP separa leitura/escrita e configurações Social/Mota, mantendo QA bloqueado; conector local encaminha classes ao dry-run gerenciado; status sem ERP.');
