import assert from 'node:assert/strict';
import express from 'express';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dir = mkdtempSync(path.join(tmpdir(), 'jar-client-'));
const bytes = Buffer.alloc(5119861, 42);
const hash = createHash('sha256').update(bytes).digest('hex');
const file = path.join(dir, 'fixture.jar');
writeFileSync(file, bytes);
const app = express();
app.use(express.json({ limit: '36mb' }));
const servers = [];
const transports = new Map();
let calls = 0;
const classesEsperadas = ['br.exemplo.Botao','br.exemplo.Evento'];
const handleCall = async request => {
    calls++;
    assert.equal(request.params.name, 'mge_modulo_upload_jar');
    const args = request.params.arguments;
    assert.equal(typeof args.confirm, 'boolean');
    assert.deepEqual(args.classesEsperadas, classesEsperadas);
    assert.equal(args.sha256Esperado, hash);
    assert.deepEqual(Buffer.from(args.conteudoBase64, 'base64'), bytes);
    return { content: [{ type: 'text', text: JSON.stringify({ dryRun: !args.confirm, sha256: hash, bytes: bytes.length }) }] };
};
app.post('/mcp', async (req, res) => {
    // Só o token do portal; nenhuma credencial do ERP sai do runtime do agente.
    assert.equal(req.headers.authorization, 'Bearer smcp_upload-test-only');
    assert.equal(req.headers['x-sankhya-password'], undefined);
    assert.equal(req.query.profile, 'cli-test');
    let transport = transports.get(req.headers['mcp-session-id']);
    if (!transport) {
        const server = new Server({ name: 'test', version: '1' }, { capabilities: { tools: {} } });
        server.setRequestHandler(CallToolRequestSchema, handleCall);
        transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID,
            onsessioninitialized: id => transports.set(id, transport) });
        servers.push(server);
        await server.connect(transport);
    }
    await transport.handleRequest(req, res, req.body);
});
app.delete('/mcp', (req, res) => {
    const transport = transports.get(req.headers['mcp-session-id']);
    return transport ? transport.handleRequest(req, res) : res.sendStatus(404);
});
const listener = app.listen(0, '127.0.0.1');
await new Promise(resolve => listener.once('listening', resolve));
try {
    const run = (expected, extra = ['--classes', classesEsperadas.join(',')]) => new Promise(resolve => {
        const child = spawn(process.execPath, ['scripts/upload-jar-client.js', '--file', file, '--profile', 'cli-test', '--cod-jar', '1', '--cod-modulo', '2', '--sha256', expected, ...extra], {
            cwd: new URL('..', import.meta.url), env: { ...process.env,
                SNK_GATEWAY_URL: `http://127.0.0.1:${listener.address().port}/mcp`,
                SNK_AGENT_TOKEN: 'smcp_upload-test-only'
            }, stdio: ['ignore', 'pipe', 'pipe']
        });
        let out = '';
        child.stdout.on('data', chunk => out += chunk);
        child.stderr.on('data', chunk => out += chunk);
        child.on('exit', code => resolve({ code, out }));
    });
    const ok = await run(hash);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /"dryRun":true/);
    assert.ok(ok.out.length < 1000);
    const repeated = await run(hash, ['--classes',classesEsperadas[0],'--classes',classesEsperadas[1]]);
    assert.equal(repeated.code,0,repeated.out);
    const confirmed = await run(hash,['--classes',classesEsperadas.join(','),'--confirm']);
    assert.equal(confirmed.code,0,confirmed.out);assert.match(confirmed.out,/\"dryRun\":false/);
    const count = calls;
    for (const badClasses of ['', 'br.exemplo.Botao,', 'br.exemplo.A;B', Array(31).fill('br.exemplo.Botao').join(',')]) {
        assert.equal((await run(hash,['--classes',badClasses])).code,1);assert.equal(calls,count);
    }
    const bad = await run('0'.repeat(64));
    assert.equal(bad.code, 1);
    assert.equal(calls, 3);
    console.log('OK: 4.88 MiB via SDK HTTP, --classes CSV/repeated, dry-run/confirm, invalid classes/hash blocked locally; no ERP.');
} finally {
    await Promise.all(servers.map(server => server.close()));
    listener.closeAllConnections();
    await new Promise(resolve => listener.close(resolve));
    rmSync(dir, { recursive: true, force: true });
}
