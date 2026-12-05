// F5: token fixo usado de uma rede nova. O gateway manda o IP real (primeiro
// X-Forwarded-For, posto pelo Caddy) ao portal; enquanto o dono não confirma
// pelo link, toda ferramenta devolve o link em vez de executar. Confirmado, segue.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';

const TOKEN = 'smcp_rede-nova-test-only';
const LINK = 'https://portal.exemplo/?confirmar_acesso=abc123';
const state = {
    clients: { social: { name: 'Social', environment: 'producao', baseUrl: 'http://127.0.0.1:9/mge', databaseType: 'oracle' } },
    tokens: { [TOKEN]: { social: 'read' } },
    stepUp: { [TOKEN]: { confirmUrl: LINK, network: '203.0.113.0/24', expiresAt: new Date(Date.now() + 600_000).toISOString() } },
};
const portal = await startFakePortal(state);
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));

const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
        SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(port), STEP_UP_RECHECK_MS: '0' } });
let stderr = '';
gateway.stderr.on('data', (c) => { stderr += c; });
const client = new Client({ name: 'step-up-test', version: '1' });
const textOf = (r) => r.content.map((c) => c.text || '').join('\n');
try {
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Gateway startup timeout: ' + stderr)), 10000);
        gateway.once('exit', (code) => { clearTimeout(timer); reject(new Error('Gateway exited: ' + code + stderr)); });
        gateway.stderr.on('data', () => { if (stderr.includes('gateway rodando')) { clearTimeout(timer); resolve(); } });
    });
    const url = new URL(`http://127.0.0.1:${port}/mcp`);
    url.searchParams.set('profile', 'social');
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: {
        Authorization: `Bearer ${TOKEN}`, 'X-Forwarded-For': '203.0.113.9, 10.0.0.1', 'User-Agent': 'teste-rede-nova/1' } } }));

    // o portal recebeu o IP público (primeiro do X-Forwarded-For) e o user-agent
    const sent = portal.calls.find((c) => c.path === '/internal/check');
    assert.equal(sent.dto.clientIp, '203.0.113.9');
    assert.equal(sent.dto.userAgent, 'teste-rede-nova/1');

    // pendente: a ferramenta não roda e devolve o link
    const blocked = await client.callTool({ name: 'mge_guia', arguments: {} });
    assert.equal(blocked.isError, true);
    assert.match(textOf(blocked), /REDE NOVA \(203\.0\.113\.0\/24\)/);
    assert.ok(textOf(blocked).includes(LINK));

    // o dono confirmou: a próxima chamada reconsulta o portal e segue
    delete state.stepUp[TOKEN];
    const ok = await client.callTool({ name: 'mge_guia', arguments: {} });
    assert.ok(!ok.isError, textOf(ok));
    assert.doesNotMatch(textOf(ok), /REDE NOVA/);
    console.log('step-up: ok');
} finally {
    await client.close().catch(() => {});
    if (gateway.exitCode === null) {
        const exited = once(gateway, 'exit');
        gateway.kill('SIGTERM');
        await exited;
    }
    await portal.close();
    const hash = createHash('sha256').update(`${TOKEN}\0social\0read`).digest('hex');
    rmSync(path.join(homedir(), '.cache', 'sankhya-agent-env', hash), { recursive: true, force: true });
}
