// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';

const env = { ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'SOCIAL', SANKHYA_SOCIAL_PROD_DB_TYPE: 'oracle', SANKHYA_MGE_PASS: 'test-only',
    SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: '32187' };
// O gateway autentica só pelo portal: um cliente com escrita e banco Oracle.
const agentToken = 'smcp_resources-test-only';
const portal = await startFakePortal({
    clients: { social: { name: 'Social', environment: 'homologacao', baseUrl: 'http://127.0.0.1:9/mge', databaseType: 'oracle' } },
    tokens: { [agentToken]: { social: 'write' } },
});
const uri = 'sankhya://guides/upload-jar';
async function verify(transport) {
    const client = new Client({ name: 'resources-test', version: '1' });
    try {
        await client.connect(transport);
        assert.ok(client.getServerCapabilities().resources);
        // As instructions chegam ao cliente também pelo gateway HTTP (caminho dos agentes).
        assert.match(client.getInstructions() || '', /mge_guia/);
        assert.match((await client.readResource({ uri: 'sankhya://guides/construtor-telas/opcoes' })).contents[0].text, /OpcaoCampo/);
        const list = await client.listResources();
        assert.ok(list.resources.some(r => r.uri === uri));
        const result = await client.readResource({ uri });
        assert.equal(result.contents[0].mimeType, 'text/markdown');
        assert.match(result.contents[0].text, /conteudoBase64/);
        assert.match(result.contents[0].text, /25 MiB/);
        await assert.rejects(client.readResource({ uri: 'sankhya://unknown' }));
        const saveGuide = await client.readResource({ uri: 'sankhya://guides/save-record' });
        assert.match(saveGuide.contents[0].text, /foreingKey/);
        assert.ok(list.resources.some(r => r.uri === 'sankhya://guides/save-record'));
        const tools = await client.listTools();
        assert.ok(tools.tools.find(t => t.name === 'mge_modulo_upload_jar').description.includes(uri));
        assert.ok(tools.tools.find(t => t.name === 'mge_generic_raw_service').description.includes('sankhya://guides/save-record'));
        // Exercise the complete HTTP -> stdio -> handler path without ERP writes.
        for (const size of [5119861, 25 * 1024 * 1024]) {
            const bytes = Buffer.alloc(size, 0xa5);
            const sha256 = createHash('sha256').update(bytes).digest('hex');
            const upload = await client.callTool({ name: 'mge_modulo_upload_jar', arguments: {
                codModulo: 173, codJar: 1, nomeArquivo: 'synthetic-test.jar',
                conteudoBase64: bytes.toString('base64'), sha256Esperado: sha256
            } });
            assert.ok(!upload.isError, JSON.stringify(upload));
            const dryRun = JSON.parse(upload.content[0].text);
            assert.equal(dryRun.dryRun, true);
            assert.equal(dryRun.wouldSend.bytes, size);
            assert.equal(dryRun.wouldSend.sha256, sha256);
        }
        const oversized = await client.callTool({ name: 'mge_modulo_upload_jar', arguments: {
            codModulo: 173, codJar: 1, nomeArquivo: 'too-large.jar',
            conteudoBase64: Buffer.alloc(25 * 1024 * 1024 + 1).toString('base64')
        } });
        assert.equal(oversized.isError, true);
        // Pelo gateway, o erro vem precedido do contexto do cliente (MCP=portal:...).
        const oversizedText = oversized.content.map(item => item.text || '').join('\n');
        assert.match(oversizedText, /25 MiB/);
        assert.match(oversizedText, /ALERTA_UPLOAD_JAR/);
        assert.match(oversizedText, /transferência autorizada/);
    } finally { await client.close(); }
}
await verify(new StdioClientTransport({ command: process.execPath, args: ['index.js'], env, stderr: 'pipe' }));
const gateway = spawn(process.execPath, ['http-server.js'], { env: { ...env, ...portal.env }, stdio: ['ignore', 'ignore', 'pipe'] });
let errors = '';
gateway.stderr.on('data', chunk => { errors += chunk; });
try {
    await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Gateway startup timeout: ' + errors)), 10000);
        gateway.once('exit', code => { clearTimeout(timeout); reject(new Error('Gateway exited: ' + code + errors)); });
        gateway.stderr.on('data', () => {
            if (errors.includes('gateway rodando')) { clearTimeout(timeout); resolve(); }
        });
    });
    await verify(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:32187/mcp?profile=social'), {
        requestInit: { headers: { Authorization: `Bearer ${agentToken}` } }
    }));
    const tooLarge = await fetch('http://127.0.0.1:32187/mcp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ padding: 'x'.repeat(36 * 1024 * 1024) })
    });
    assert.equal(tooLarge.status, 413);
    const alert = await tooLarge.json();
    assert.equal(alert.error.data.codigo, 'HTTP_BODY_TOO_LARGE');
    assert.match(alert.error.message, /ALERTA_UPLOAD_JAR/);
    assert.match(alert.error.message, /não trunque/);
} finally {
    const exited = once(gateway, 'exit');
    gateway.kill('SIGTERM');
    await exited;
    await portal.close();
}
console.log('OK: resources and dry-run upload of 5,119,861 bytes / 25 MiB; oversized rejected via stdio and HTTP. No ERP requests.');
