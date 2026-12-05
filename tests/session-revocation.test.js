// F4: uma sessão MCP já aberta cai quando o portal deixa de aceitar a credencial
// (token revogado, expirado ou sessão de login vencida). Antes, a sessão seguia
// até ficar ociosa, mesmo com o token revogado.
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

const TOKEN = 'smcp_sessao-revogada-test-only';
const state = {
    clients: { social: { name: 'Social', environment: 'producao', baseUrl: 'http://127.0.0.1:9/mge', databaseType: 'oracle' } },
    tokens: { [TOKEN]: { social: 'read' } },
};
const portal = await startFakePortal(state);
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));

const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
        SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(port), IDENTITY_RECHECK_MS: '0' } });
let stderr = '';
gateway.stderr.on('data', (c) => { stderr += c; });
const client = new Client({ name: 'session-revocation-test', version: '1' });
try {
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Gateway startup timeout: ' + stderr)), 10000);
        gateway.once('exit', (code) => { clearTimeout(timer); reject(new Error('Gateway exited: ' + code + stderr)); });
        gateway.stderr.on('data', () => { if (stderr.includes('gateway rodando')) { clearTimeout(timer); resolve(); } });
    });
    const url = new URL(`http://127.0.0.1:${port}/mcp`);
    url.searchParams.set('profile', 'social');
    await client.connect(new StreamableHTTPClientTransport(url,
        { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));

    // credencial válida: a sessão funciona e o gateway confere no portal a cada chamada
    const before = portal.calls.filter((c) => c.path === '/internal/check').length;
    assert.ok((await client.listTools()).tools.length > 0);
    assert.ok(portal.calls.filter((c) => c.path === '/internal/check').length > before, 'gateway conferiu a credencial');

    // revogado no portal → a próxima chamada da sessão aberta é recusada com 401
    delete state.tokens[TOKEN];
    await assert.rejects(client.listTools(), (err) => {
        assert.match(String(err?.message), /401|revogada|Unauthorized/i);
        return true;
    });
    console.log('session-revocation: ok');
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
