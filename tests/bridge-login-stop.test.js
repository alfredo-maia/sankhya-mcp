// A conexão só para em falha de login real; dados com "bloqueado" não param.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';

const calls = [];
const replies = {
  dados: { content: [{ type: 'text', text: '{"rows":[[18,"TIPO DE TÍTULOS BLOQUEADOS NO CAIXA"]]}' }] },
  politica: { isError: true, content: [{ type: 'text', text: 'Ferramenta mge_crud_save bloqueada: este perfil é somente leitura.' }] },
  login: { isError: true, content: [{ type: 'text', text: 'Erro ao executar mge_session_status: Falha no login Sankhya (usuário test): {"status":"0"}' }] },
};
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const message = JSON.parse(Buffer.concat(chunks));
  calls.push(message);
  const result = replies[message.params?.arguments?.caso] ?? { tools: [] };
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`);
});
server.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const child = spawn(process.execPath, ['-e', readFileSync(new URL('../agent-env-bridge.cjs', import.meta.url), 'utf8'), 'sankhya-test'], {
  env: { ...process.env, SNK_GATEWAY_URL: `http://127.0.0.1:${server.address().port}/mcp`, SNK_GATEWAY_TOKEN: 'synthetic-token',
    SNK_TEST_URL: 'http://erp.invalid/mge', SNK_TEST_USER: 'test', SNK_TEST_PASS: 'synthetic-password', SNK_AGENT_ID: 'test-agent' },
  stdio: ['pipe', 'pipe', 'pipe'],
});
const lines = createInterface({ input: child.stdout });
const iterator = lines[Symbol.asyncIterator]();
let nextId = 1;
async function call(caso) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name: 'mge_dbexplorer_query', arguments: { caso } } }) + '\n');
  return JSON.parse((await iterator.next()).value);
}
try {
  assert.ok((await call('dados')).result, 'dados com "bloqueado" voltam normalmente');
  assert.ok((await call('dados')).result, 'chamada seguinte ainda chega ao gateway');
  assert.equal((await call('politica')).result.isError, true, 'recusa da política volta como erro da ferramenta');
  assert.ok((await call('dados')).result, 'recusa da política não para a conexão');
  assert.equal(calls.length, 4);
  assert.equal((await call('login')).result.isError, true, 'falha de login volta ao agente');
  const parado = await call('dados');
  assert.match(parado.error.message, /Não repetir login/);
  assert.equal(calls.length, 5, 'depois da falha de login nada mais chega ao gateway');
  console.log('OK: dados e recusas com "bloqueado" não param a conexão; falha de login para sem nova chamada.');
} finally {
  child.kill();
  lines.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
