// Fluxo completo da mge_servidor_log contra um ERP simulado:
// pacote comum, recusa com NullPointerException (homologação Social, 11/12/2026),
// ERP lento (produção, 08/12/2026: estourava os 20 s gerais), Proteção Avançada de Dados,
// download demorado (produção, 12/12/2026: 295 MB em ~16 min), limite de tamanho e disco limpo.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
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
const serverLog = [
  '2026-12-11 15:56:00,000 INFO  [org.jboss] ok',
  '2026-12-11 15:57:00,000 ERROR [br.com.sankhya] (default task-3) Erro no getLog',
  'java.lang.NullPointerException',
  '\tat br.com.sankhya.core.cfg.AdministracaoServidorSP.createLogZipFile(AdministracaoServidorSP.java:210)',
  '2026-12-11 15:58:00,000 ERROR [br.com.sankhya.dataset] save recusado',
  'br.com.sankhya.CARuntimeException: módulo inválido password=SEGREDO',
  '\tat br.com.X.y(X.java:1)',
  ''
].join('\n');
const comum = zip({ 'server.log': serverLog, 'standalone/.ald/cb-1.log': 'grande e irrelevante\n', 'mge-ds.xml': '<password>X</password>' });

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
    const corpo = modo === 'protegido' ? protegido : comum;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': corpo.length });
    // download-lento: duas pausas de 0,7 s (cada uma abaixo do prazo de inatividade de 1 s)
    if (modo === 'download-lento') {
      res.write(corpo.subarray(0, 10)); await new Promise((r) => setTimeout(r, 700));
      res.write(corpo.subarray(10, 20)); await new Promise((r) => setTimeout(r, 700));
      return res.end(corpo.subarray(20));
    }
    // download-parado: o ERP para de mandar bytes por mais que o prazo de inatividade
    if (modo === 'download-parado') { res.write(corpo.subarray(0, 10)); await new Promise((r) => setTimeout(r, 1500)); return res.end(corpo.subarray(10)); }
    return res.end(corpo);
  }
  res.writeHead(404); res.end();
});
server.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));

Object.assign(process.env, {
  INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'perfil-log',
  SANKHYA_MGE_PASS: 'test-only', SANKHYA_BASE_URL: `http://127.0.0.1:${server.address().port}`,
  SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
  SANKHYA_HTTP_TIMEOUT_MS: '500', SANKHYA_LOG_TIMEOUT_MS: '1000', SANKHYA_LOG_WAIT_MS: '3000',
  TMPDIR: path.join(dir, 'tmp')
});
mkdirSync(process.env.TMPDIR);
const tempsDoLog = () => readdirSync(process.env.TMPDIR).filter((n) => n.startsWith('snkia-log-'));
const { default: tools } = await import('../tools/servidor-log.js');
const tool = tools.find((t) => t.definition.name === 'mge_servidor_log');
const texto = (r) => r.content.map((c) => c.text).join('\n');

try {
  // 1) pacote comum: só as stack traces do server.log; nada do mge-ds.xml nem do .ald; disco limpo
  const r1 = JSON.parse(texto(await tool.handler({})));
  assert.equal(r1.status, 'pronto');
  assert.deepEqual(r1.lidos, ['server.log']);
  assert.equal(r1.blocosDeErro, 2);
  assert.equal(r1.stacks.length, 2);
  assert.match(r1.stacks[0].stack, /CARuntimeException/, 'mais recente primeiro');
  assert.doesNotMatch(JSON.stringify(r1), /SEGREDO|<password>|grande e irrelevante/);
  assert.equal(r1.protegidoPorSenha, false);
  assert.ok(senhas[0].length >= 20, 'senha aleatória enviada (a zip4j recusa senha vazia)');
  assert.deepEqual(tempsDoLog(), [], 'pacote apagado do disco depois da leitura');

  //    só a stack trace pedida, reaproveitando a leitura (sem novo getLog)
  const antes = senhas.length;
  const r2 = JSON.parse(texto(await tool.handler({ contem: 'NullPointer', janelaInicio: '15:56:30', janelaFim: '15:57:30' })));
  assert.equal(senhas.length, antes, 'filtro novo não baixa de novo');
  assert.equal(r2.stacks.length, 1);
  assert.match(r2.stacks[0].stack, /AdministracaoServidorSP\.createLogZipFile/);
  assert.equal(r2.stacks[0].ultima, '2026-12-11 15:57:00');

  // 2) recusa do ERP com NullPointerException: mensagem explica e orienta
  modo = 'npe';
  const npe = await tool.handler({ atualizar: true });
  assert.equal(npe.isError, true);
  assert.match(texto(npe), /NullPointerException/);
  assert.match(texto(npe), /interna do ERP/);

  // 3) getLog leva 800 ms: passaria do limite geral (500 ms), mas o do log (1 s) vale
  modo = 'medio';
  const medio = JSON.parse(texto(await tool.handler({})));
  assert.equal(medio.status, 'pronto');

  //    getLog leva 1,5 s, acima do limite do log: erro claro, sem "timeout of 20000ms".
  modo = 'lento';
  const lento = await tool.handler({ atualizar: true });
  assert.equal(lento.isError, true);
  assert.match(texto(lento), /não terminou de montar o pacote de log em 1 s/);

  // 4) download mais longo que a espera da chamada: responde "em andamento" e a chamada
  //    seguinte pega o resultado da mesma leitura
  modo = 'download-lento';
  process.env.SANKHYA_LOG_WAIT_MS = '300';
  const andando = JSON.parse(texto(await tool.handler({ atualizar: true })));
  assert.equal(andando.status, 'em andamento');
  assert.equal(andando.fase, 'baixando o pacote');
  assert.equal(andando.baixadoMB !== null, true);
  assert.match(andando.orientacao, /Chame mge_servidor_log de novo/);
  const getLogs = senhas.length;
  process.env.SANKHYA_LOG_WAIT_MS = '5000';
  const fim = JSON.parse(texto(await tool.handler({ contem: 'CARuntime' })));
  assert.equal(fim.status, 'pronto');
  assert.equal(senhas.length, getLogs, 'a segunda chamada acompanha a mesma leitura');
  assert.equal(fim.stacks.length, 1);
  assert.deepEqual(tempsDoLog(), []);

  //    ERP para de mandar bytes: corta pela inatividade, com mensagem clara, e limpa o disco
  modo = 'download-parado';
  const parado = await tool.handler({ atualizar: true });
  assert.equal(parado.isError, true);
  assert.match(texto(parado), /parou de enviar o pacote de log por 1 s/);
  assert.deepEqual(tempsDoLog(), []);

  // 5) pacote acima do limite: recusa sem gravar o resto e limpa o disco
  modo = 'comum';
  process.env.SANKHYA_LOG_MAX_MB = String(100 / 1048576);
  const grande = await tool.handler({ atualizar: true });
  assert.equal(grande.isError, true);
  assert.match(texto(grande), /limite do pacote de log/);
  assert.deepEqual(tempsDoLog(), []);
  delete process.env.SANKHYA_LOG_MAX_MB;

  // 6) Proteção Avançada de Dados: o pacote vem cifrado. O ERP simulado devolve um pacote
  //    real da zip4j feito com outra senha, então a tool tem de dizer que não abriu (a
  //    decifragem correta está provada em servidor-log.test.js).
  modo = 'protegido';
  senhas.length = 0;
  const prot = await tool.handler({ atualizar: true });
  assert.equal(prot.isError, true);
  assert.match(texto(prot), /protegido por senha.*não confere/s);
  assert.deepEqual(tempsDoLog(), []);
  console.log('servidor-log-fluxo: ok');
} finally {
  server.close();
}
