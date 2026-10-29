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
const server = new Server({ name: 'test', version: '1' }, { capabilities: { tools: {} } });
const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID });
let calls = 0;
server.setRequestHandler(CallToolRequestSchema, async request => {
    calls++;
    assert.equal(request.params.name, 'mge_modulo_upload_jar');
    const args = request.params.arguments;
    assert.equal(args.confirm, false);
    assert.equal(args.sha256Esperado, hash);
    assert.deepEqual(Buffer.from(args.conteudoBase64, 'base64'), bytes);
    return { content: [{ type: 'text', text: JSON.stringify({ dryRun: true, sha256: hash, bytes: bytes.length }) }] };
});
await server.connect(transport);
app.post('/mcp', (req, res) => transport.handleRequest(req, res, req.body));
app.delete('/mcp', (req, res) => transport.handleRequest(req, res));
const listener = app.listen(0, '127.0.0.1');
await new Promise(resolve => listener.once('listening', resolve));
try {
    const run = expected => new Promise(resolve => {
        const child = spawn(process.execPath, ['scripts/upload-jar-client.js', '--file', file, '--profile', 'sankhya-test', '--cod-jar', '1', '--cod-modulo', '2', '--sha256', expected], {
            cwd: new URL('..', import.meta.url), env: { ...process.env,
                SNK_GATEWAY_URL: `http://127.0.0.1:${listener.address().port}/mcp`,
                SNK_GATEWAY_TOKEN: 'test', SNK_AGENT_ID: randomUUID(),
                SNK_TEST_URL: 'http://test.invalid/mge', SNK_TEST_USER: 'test', SNK_TEST_PASS: 'test'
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
    const bad = await run('0'.repeat(64));
    assert.equal(bad.code, 1);
    assert.equal(calls, 1);
    console.log('OK: 4.88 MiB via SDK HTTP, dry-run default, hash mismatch blocked locally; no ERP.');
} finally {
    await server.close();
    listener.closeAllConnections();
    await new Promise(resolve => listener.close(resolve));
    rmSync(dir, { recursive: true, force: true });
}
