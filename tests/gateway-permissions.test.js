import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { agentProfiles, resolveAgentProfile } from '../agent-profiles.js';

const profileName = 'sankhya-social-producao-interno';
const profile = agentProfiles[profileName];
const leader = '605a370b-ac7f-41a5-90e2-cdecf8fc1d61';
const qa = '934765bd-eacc-4560-b4cf-ed97b62aed9e';
const token = 'gateway-permissions-test-only';
const cacheDirs = new Set();
function headers(agent, requested) {
    const values = { Authorization: `Bearer ${token}`, 'X-Sankhya-Agent': agent,
        'X-Sankhya-Url': profile.url, 'X-Sankhya-User': profile.user,
        'X-Sankhya-Password': Buffer.from('gateway-permissions-test-only').toString('base64'),
        'X-Sankhya-Allow-Write': requested };
    const access = resolveAgentProfile({ query: { profile: profileName }, header: key => values[key] });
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
        SANKHYA_HTTP_TOKEN: token, SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(port) } });
let stderr = '';
gateway.stderr.on('data', chunk => { stderr += chunk; });
const clients = [];
async function connect(agent, requested) {
    const client = new Client({ name: 'gateway-permissions-test', version: '1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp?profile=${profileName}`),
        { requestInit: { headers: headers(agent, requested) } }));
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
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.upstreams.length, 3); // Líder leitura/escrita e QA leitura.
} finally {
    for (const client of clients) await client.close();
    if (gateway.exitCode === null) {
        const exited = once(gateway, 'exit');
        gateway.kill('SIGTERM');
        await exited;
    }
    for (const dir of cacheDirs) rmSync(dir, { recursive: true, force: true });
}
console.log('OK: HTTP mantém leitura/escrita separadas e bloqueia QA na Social; somente dry-runs, sem chamadas ao ERP.');
