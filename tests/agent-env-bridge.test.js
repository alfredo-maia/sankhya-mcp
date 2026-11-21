import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'bridge-jar-'));
const file = path.join(dir, 'fixture.jar');
const bytes = Buffer.alloc(5119861, 42);
writeFileSync(file, bytes);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const classesEsperadas = ['br.exemplo.Botao', 'br.exemplo.Evento'];
const calls = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const message = JSON.parse(Buffer.concat(chunks));
  calls.push(message);
  let result = {};
  if (message.method === 'tools/list') result = { tools: [{ name: 'mge_modulo_upload_jar' }] };
  if (message.method === 'tools/call') {
    assert.equal(message.params.name, 'mge_modulo_upload_jar');
    const args = message.params.arguments;
    assert.equal(args.caminhoArquivoCliente, undefined);
    assert.equal(args.caminhoArquivoLocal, undefined);
    assert.equal(args.sha256Esperado, sha256);
    assert.deepEqual(args.classesEsperadas, classesEsperadas);
    assert.deepEqual(Buffer.from(args.conteudoBase64, 'base64'), bytes);
    result = { content: [{ type: 'text', text: JSON.stringify({ dryRun: !args.confirm, sha256, bytes: bytes.length }) }] };
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'fixture-session' });
  res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`);
});
server.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const child = spawn(process.execPath, ['-e', readFileSync(new URL('../agent-env-bridge.cjs', import.meta.url), 'utf8'), 'sankhya-test'], {
  env: { ...process.env, SNK_GATEWAY_URL: `http://127.0.0.1:${server.address().port}/mcp`, SNK_GATEWAY_TOKEN: 'synthetic-token',
    SNK_TEST_URL: 'http://erp.invalid/mge', SNK_TEST_USER: 'test', SNK_TEST_PASS: 'synthetic-password', SNK_AGENT_ID: 'test-agent' },
  stdio: ['pipe', 'pipe', 'pipe']
});
const lines = createInterface({ input: child.stdout });
const iterator = lines[Symbol.asyncIterator]();
let nextId = 1;
async function request(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }) + '\n');
  const line = await iterator.next();
  assert.ok(line.value.length < 12000, 'Output must not contain binary data');
  assert.ok(!line.value.includes('synthetic-password'));
  return JSON.parse(line.value);
}
try {
  const listed = await request('tools/list');
  const localTool = listed.result.tools.find(t => t.name === 'mge_modulo_upload_jar_local');
  assert.match(localTool.description, /v2\.0\.0/);
  assert.equal(localTool.inputSchema.properties.classesEsperadas.minItems, 1);
  assert.equal(localTool.inputSchema.properties.classesEsperadas.maxItems, 30);
  const args = { caminhoArquivoCliente: file, codJar: 1, codModulo: 2, sha256Esperado: sha256, classesEsperadas };
  const upload = arguments_ => request('tools/call', { name: 'mge_modulo_upload_jar_local', arguments: arguments_ });
  const dry = await upload(args);
  assert.equal(JSON.parse(dry.result.content[0].text).dryRun, true);
  const confirmed = await upload({ ...args, confirm: true });
  assert.equal(JSON.parse(confirmed.result.content[0].text).dryRun, false);
  const count = calls.length;
  for (const bad of [ { ...args, sha256Esperado: '0'.repeat(64) }, { ...args, caminhoArquivoCliente: path.join(dir, 'missing.jar') },
    { ...args, caminhoArquivoCliente: 'relative.jar' }, { ...args, confirm: 'true' }, { ...args, conteudoBase64: 'invented' }, { ...args, classesEsperadas: [] },
    { ...args, classesEsperadas: 'br.exemplo.Botao' }, { ...args, classesEsperadas: ['br.exemplo.Classe;DROP'] },
    { ...args, classesEsperadas: [null] }, { ...args, classesEsperadas: Array(31).fill('br.exemplo.Botao') } ]) {
    assert.ok((await upload(bad)).error);
    assert.equal(calls.length, count, 'Invalid input must never reach gateway');
  }
  console.log('OK: bridge advertises local tool; reads 4.88 MiB, forwards classes, dry-run/confirm and exact hash; invalid inputs stay local; no ERP.');
} finally {
  child.kill();
  lines.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
