// Fluxo completo da mge_servidor_log contra um ERP simulado:
// pacote comum, recusa com NullPointerException (homologação Social, 11/12/2026),
// ERP lento (produção, 08/12/2026: estourava os 20 s gerais) e Proteção Avançada de Dados.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = mkdtempSync(path.join(tmpdir(), 'servidor-log-fluxo-'));
const protegido = readFileSync(new URL('./fixtures/servidor-log/server.log_20261211155500_logWithPass.zip', import.meta.url));

function zip(files) {
  const parts = [], cd = []; let off = 0;
  for (const [name, data] of Object.entries(files)) {
    const c = zlib.deflateRawSync(Buffer.from(data)); const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(c.length, 18); lh.writeUInt32LE(Buffer.byteLength(data), 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(c.length, 20); ch.writeUInt32LE(Buffer.byteLength(data), 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, n, c); cd.push(ch, n); off += 30 + n.length + c.length;
  }
  const cdb = Buffer.concat(cd); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdb, e]);
}
const comum = zip({ 'server.log': '2026-12-11 15:56:00,000 INFO  ok\n', 'mge-ds.xml': '<password>X</password>' });

let modo = 'comum';
const senhas = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const url = new URL(req.url, 'http://x');
  const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (url.searchParams.get('serviceName') === 'MobileLoginSP.login') return json({ status: '1', responseBody: { jsessionid: { $: 'SESS' } } });
  if (url.searchParams.get('serviceName') === 'AdministracaoServidorSP.getLog') {
    const body = JSON.parse(Buffer.concat(chunks)).requestBody;
    senhas.push(body.passwordZip);
    if (modo === 'npe') return json({ status: '0', statusMessage: 'java.lang.NullPointerException' });
    if (modo === 'medio') { await new Promise((r) => setTimeout(r, 800)); return json({ status: '1', responseBody: { log: { fileName: 'server.log_1.zip' } } }); }
    if (modo === 'lento') { await new Promise((r) => setTimeout(r, 1500)); return json({ status: '1', responseBody: { log: { fileName: 'server.log_1.zip' } } }); }
    if (modo === 'protegido') return json({ status: '1', responseBody: { log: { fileName: 'server.log_1_logWithPass.zip' } } });
    return json({ status: '1', responseBody: { log: { fileName: 'server.log_1.zip' } } });
  }
  if (url.pathname === '/mge/downloadTempFile.mge') {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    return res.end(modo === 'protegido' ? protegido : comum);
  }
  res.writeHead(404); res.end();
});
server.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));

Object.assign(process.env, {
  INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'perfil-log',
  SANKHYA_MGE_PASS: 'test-only', SANKHYA_BASE_URL: `http://127.0.0.1:${server.address().port}`,
  SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
  SANKHYA_HTTP_TIMEOUT_MS: '500', SANKHYA_LOG_TIMEOUT_MS: '1000'
});
const { default: tools } = await import('../tools/servidor-log.js');
const tool = tools.find((t) => t.definition.name === 'mge_servidor_log');
const texto = (r) => r.content.map((c) => c.text).join('\n');

try {
  // 1) pacote comum: lista os logs, nunca o mge-ds.xml; senha sempre aleatória e não vazia
  const lista = JSON.parse(texto(await tool.handler({})));
  assert.deepEqual(lista.logs.map((l) => l.nome), ['server.log']);
  assert.deepEqual(lista.naoExibidos, ['mge-ds.xml']);
  assert.equal(lista.protegidoPorSenha, false);
  assert.ok(senhas[0].length >= 20, 'senha aleatória enviada (a zip4j recusa senha vazia)');

  // 2) recusa do ERP com NullPointerException: mensagem explica e orienta
  modo = 'npe';
  const npe = await tool.handler({});
  assert.equal(npe.isError, true);
  assert.match(texto(npe), /NullPointerException/);
  assert.match(texto(npe), /interna do ERP/);
  assert.match(texto(npe), /server\.log/);

  // 3) getLog leva 800 ms: passaria do limite geral (500 ms), mas o do log (1 s) vale
  modo = 'medio';
  const medio = JSON.parse(texto(await tool.handler({ arquivo: 'server.log' })));
  assert.match(medio.log, /INFO  ok/);

  //    getLog leva 1,5 s, acima do limite do log: erro claro, sem "timeout of 20000ms".
  modo = 'lento';
  const lento = await tool.handler({});
  assert.equal(lento.isError, true);
  assert.match(texto(lento), /não terminou de montar o pacote de log em 1 s/);
  assert.match(texto(lento), /SANKHYA_LOG_TIMEOUT_MS/);

  // 4) Proteção Avançada de Dados: o pacote vem cifrado. O ERP simulado devolve um pacote
  //    real da zip4j feito com outra senha, então a tool tem de dizer que não abriu (a
  //    decifragem correta do mesmo arquivo está provada em servidor-log.test.js).
  modo = 'protegido';
  senhas.length = 0;
  const prot = await tool.handler({});
  assert.equal(prot.isError, true);
  assert.match(texto(prot), /protegido por senha.*não confere/s);
  assert.equal(new Set(senhas).size, senhas.length, 'cada tentativa usa uma senha nova');
  console.log('servidor-log-fluxo: ok');
} finally {
  server.close();
}
