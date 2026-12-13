import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = mkdtempSync(path.join(tmpdir(), 'sankhya-log-test-'));
process.env.INFISICAL_CLIENT_ID = '';
process.env.INFISICAL_CLIENT_SECRET = '';
process.env.SANKHYA_TARGET = 'SOCIAL';
process.env.SANKHYA_MGE_PASS = 'test-only';
process.env.SANKHYA_LOG_PATH = path.join(dir, 'audit.log');

const { extrairNomeArquivo, mascarar, RESOURCE_ID, explicarRecusa, LOG_TIMEOUT_MS } = await import('../tools/servidor-log.js');
const P = await import('../core/log-pacote.js');
const { READ_TOOLS } = await import('../core/tool-policy.js');

assert.equal(RESOURCE_ID, 'br.com.sankhya.core.cfg.AdministracaoServidor');
assert.ok(READ_TOOLS.has('mge_servidor_log'), 'tool de log é só leitura');

// nome do arquivo em formatos plausíveis da resposta
assert.equal(extrairNomeArquivo({ responseBody: { arquivo: { name: 'log_123.zip' } } }), 'log_123.zip');
assert.equal(extrairNomeArquivo({ responseBody: { fileName: { $: 'x.zip' }, nome: 'y' } }), 'x.zip');
assert.equal(extrairNomeArquivo({ status: '1' }), null);

// máscara de segredos
assert.match(mascarar('jdbc password=abc123 user=x'), /password=\*\*\*/);
assert.doesNotMatch(mascarar('"senha": "segredo"'), /segredo/);

// blocos de erro: linha com data + stack trace; iguais viram um grupo; "Caused by" sempre fica
const linhasLog = [
  '2026-11-11 12:31:00,000 INFO  [org.jboss] antes',
  '2026-11-11 12:32:24,325 ERROR [br.com.sankhya] (default task-7) Falha no getLog: java.lang.NullPointerException',
  'java.lang.NullPointerException',
  '\tat br.com.sankhya.core.cfg.AdministracaoServidorSP.createLogZipFile(AdministracaoServidorSP.java:210)',
  '\tat br.com.sankhya.core.cfg.AdministracaoServidorSP.getLog(AdministracaoServidorSP.java:120)',
  '2026-11-11 12:35:00,000 WARN  [x] aviso sem stack password=SEGREDO',
  '2026-11-11 12:40:00,000 ERROR [br.com.sankhya] (default task-9) Falha no getLog: java.lang.NullPointerException',
  'java.lang.NullPointerException',
  '\tat br.com.sankhya.core.cfg.AdministracaoServidorSP.createLogZipFile(AdministracaoServidorSP.java:210)',
  '\tat br.com.sankhya.core.cfg.AdministracaoServidorSP.getLog(AdministracaoServidorSP.java:120)',
  '2026-11-12 08:00:00,000 ERROR [br.com.sankhya.dataset] save recusado',
  'br.com.sankhya.CARuntimeException: módulo inválido',
  ...Array.from({ length: 200 }, (_, i) => `\tat br.com.X.m${i}(X.java:${i})`),
  'Caused by: java.sql.SQLException: ORA-00001 token=abc',
  '\tat oracle.jdbc.Y(Y.java:1)',
  '2026-11-12 08:01:00,000 INFO  [org.jboss] depois'
];
const col = P.criarColetorDeErros();
col.arquivo('server.log');
linhasLog.forEach(col.linha);
const res = col.fim();
assert.equal(res.blocosDeErro, 3, 'WARN sem stack não é erro');
assert.equal(res.grupos.length, 2, 'as duas NPE iguais viram um grupo');
assert.deepEqual(res.periodo, { de: '2026-11-11 12:31:00', ate: '2026-11-12 08:01:00' });
const npe = res.grupos.find((g) => /NullPointer/.test(g.stack));
assert.equal(npe.ocorrencias, 2);
assert.equal(npe.primeira, '2026-11-11 12:32:24');
assert.equal(npe.ultima, '2026-11-11 12:40:00');
assert.match(npe.stack, /task-9/, 'fica o texto da ocorrência mais recente');
const ora = res.grupos.find((g) => /CARuntime/.test(g.stack));
assert.match(ora.stack, /Caused by: java\.sql\.SQLException/, 'Caused by não se perde no corte');
assert.match(ora.stack, /linhas omitidas/);
assert.match(ora.causaRaiz, /^Caused by: java\.sql\.SQLException/);
assert.doesNotMatch(ora.stack, /abc/, 'segredos mascarados');
let sel = P.selecionarStacks(res.grupos, { contem: 'nullpointer' });
assert.equal(sel.total, 1);
assert.equal(sel.stacks[0].ocorrencias, 2);
sel = P.selecionarStacks(res.grupos, { inicio: '12:39:00', fim: '12:41:00' });
assert.equal(sel.total, 1, 'janela só por hora');
assert.equal(sel.stacks[0].ocorrencias, 1, 'conta só as ocorrências da janela');
assert.equal(P.selecionarStacks(res.grupos, { inicio: '2026-11-13 00:00:00' }).total, 0);
sel = P.selecionarStacks(res.grupos, {});
assert.match(sel.stacks[0].stack, /CARuntime/, 'mais recente primeiro');
assert.equal(P.selecionarStacks(res.grupos, { max: 1 }).stacks.length, 1);

// stack trace pelo stderr: o WildFly põe data em cada linha; vira um bloco só por thread
{
  const c = P.criarColetorDeErros();
  c.arquivo('server.log');
  const st = (th, x) => `2026-12-13 17:15:02,038 ERROR [stderr] (default task-${th}) ${x}`;
  for (let k = 0; k < 2; k++) {
    c.linha(st(7, 'java.lang.NullPointerException: campo nulo'));
    c.linha(st(7, '\tat br.com.sankhya.modelcore.util.DataSetEntity.addField(DataSetEntity.java:48)'));
    c.linha(st(9, 'outra thread no meio: mensagem solta'));
    c.linha(st(7, '\tat br.com.sankhya.modelcore.facades.CRUDServiceProviderBean.loadRecords(CRUDServiceProviderBean.java:309)'));
    c.linha(st(7, 'Caused by: java.sql.SQLException: falhou'));
    c.linha(st(7, '\t... 12 more'));
  }
  const r = c.fim();
  const npe = r.grupos.filter((g) => /NullPointer/.test(g.stack));
  assert.equal(npe.length, 1, 'frames do stderr não viram grupos separados');
  assert.equal(npe[0].ocorrencias, 2);
  assert.match(npe[0].stack, /addField[\s\S]*loadRecords[\s\S]*Caused by: java\.sql\.SQLException/);
  assert.doesNotMatch(npe[0].stack, /outra thread/);
  assert.match(npe[0].causaRaiz, /^Caused by: java\.sql\.SQLException/);
  assert.equal(r.grupos.length, 2, 'a NPE da task-7 e a mensagem ERROR solta da task-9');
}

// zip sintético em disco: entradas e linhas lidas em fluxo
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
const { readFileSync, writeFileSync } = await import('node:fs');
const texto = linhasLog.join('\r\n');
const zp = path.join(dir, 'sintetico.zip');
writeFileSync(zp, zip({ 'server.log': texto, 'mge-ds.xml': '<password>SEGREDO</password>' }));
assert.equal(await P.ehZipArquivo(zp), true);
const ents = await P.entradasDoZip(zp);
assert.deepEqual(ents.map((e) => e.nome), ['server.log', 'mge-ds.xml']);
const lidas = [];
await P.lerLinhas(P.etapasDaEntrada(zp, ents[0]), (l) => lidas.push(l));
assert.deepEqual(lidas, linhasLog, 'linhas iguais, sem \\r');

// server.log em Latin-1 (como o do ERP em produção) e arquivos fora de ordem de data
{
  const latin = path.join(dir, 'latin.zip');
  writeFileSync(latin, zip({ 'server.log': 'x' }));
  const corpo = Buffer.from('2026-12-13 10:00:00,000 ERROR [a] Erro de autenticação na sessão\n\tat a.B(B.java:1)\n', 'latin1');
  const { Readable } = await import('node:stream');
  const vistas = []; await P.lerLinhas([Readable.from([corpo.subarray(0, 37), corpo.subarray(37)])], (l) => vistas.push(l));
  assert.equal(vistas[0], '2026-12-13 10:00:00,000 ERROR [a] Erro de autenticação na sessão', 'Latin-1 vira texto certo, mesmo cortado no meio');
  const utf = []; await P.lerLinhas([Readable.from([Buffer.from('ação\n', 'utf8')])], (l) => utf.push(l));
  assert.deepEqual(utf, ['ação'], 'UTF-8 continua UTF-8');
  const c2 = P.criarColetorDeErros();
  c2.arquivo('server.log'); c2.linha('2026-12-13 00:00:00,000 INFO hoje');
  c2.arquivo('server.log.2026-11-16'); c2.linha('2026-11-16 23:54:08,000 INFO antes');
  assert.deepEqual(c2.fim().periodo, { de: '2026-11-16 23:54:08', ate: '2026-12-13 00:00:00' });
}

// pacote de verdade do 4.36 com Proteção Avançada de Dados (zip4j, AES-256), decifrado em fluxo
const protegido = readFileSync(new URL('./fixtures/servidor-log/server.log_20261211155500_logWithPass.zip', import.meta.url));
const pp = path.join(dir, 'protegido.zip'); writeFileSync(pp, protegido);
const cif = (await P.entradasDoZip(pp)).find((e) => e.metodo === 99);
const interno = path.join(dir, 'interno.zip');
await P.decifrarEntradaParaArquivo(pp, cif, 'Tst_s3nha-ALEATORIA_09', interno, 1048576);
const ei = await P.entradasDoZip(interno);
assert.ok(ei.some((e) => e.nome === 'mge-ds.xml'), 'o ZIP interno é o pacote original');
const sl = []; await P.lerLinhas(P.etapasDaEntrada(interno, ei.find((e) => e.nome === 'server.log')), (l) => sl.push(l));
assert.match(sl.join('\n'), /linha protegida/);
assert.match(P.mascarar(sl.join('\n')), /password=\*\*\*/);
await assert.rejects(P.decifrarEntradaParaArquivo(pp, cif, 'senha-errada', interno, 1048576), /não confere/);
const adulterado = Buffer.from(protegido); adulterado[120] ^= 0xff;
const pa = path.join(dir, 'adulterado.zip'); writeFileSync(pa, adulterado);
await assert.rejects((async () => P.decifrarEntradaParaArquivo(pa, (await P.entradasDoZip(pa)).find((e) => e.metodo === 99), 'Tst_s3nha-ALEATORIA_09', interno, 1048576))(), /corrompido|não confere|inválido/);
await assert.rejects(P.decifrarEntradaParaArquivo(pp, cif, 'Tst_s3nha-ALEATORIA_09', interno, 10), /limite do pacote de log/);

// AES em vários pedaços de leitura (pacote grande): cifra de referência bloco a bloco
{
  const crypto = await import('node:crypto');
  const claro = zip({ 'server.log': Array.from({ length: 60000 }, (_, i) => `2026-12-12 10:00:00,000 INFO linha ${i} ${'x'.repeat(i % 37)}`).join('\n') });
  const senha = 'outra-Senha_123';
  const sal = crypto.randomBytes(16);
  const mat = crypto.pbkdf2Sync(senha, sal, 1000, 66, 'sha1');
  const ecb = crypto.createCipheriv('aes-256-ecb', mat.subarray(0, 32), null); ecb.setAutoPadding(false);
  const cifrado = Buffer.alloc(claro.length);
  for (let off = 0, n = 1; off < claro.length; off += 16, n++) {
    const c = Buffer.alloc(16); c.writeUInt32LE(n, 0);
    const k = ecb.update(c);
    for (let j = 0; j < 16 && off + j < claro.length; j++) cifrado[off + j] = claro[off + j] ^ k[j];
  }
  const mac = crypto.createHmac('sha1', mat.subarray(32, 64)).update(cifrado).digest().subarray(0, 10);
  const dados = Buffer.concat([sal, mat.subarray(64), cifrado, mac]);
  const nome = Buffer.from('server.log_1.zip');
  const ex = Buffer.alloc(11); ex.writeUInt16LE(0x9901, 0); ex.writeUInt16LE(7, 2); ex.writeUInt16LE(2, 4); ex.write('AE', 6); ex[8] = 3; ex.writeUInt16LE(0, 9);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(1, 6); lh.writeUInt16LE(99, 8); lh.writeUInt32LE(dados.length, 18); lh.writeUInt32LE(claro.length, 22); lh.writeUInt16LE(nome.length, 26); lh.writeUInt16LE(ex.length, 28);
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(1, 8); ch.writeUInt16LE(99, 10); ch.writeUInt32LE(dados.length, 20); ch.writeUInt32LE(claro.length, 24); ch.writeUInt16LE(nome.length, 28); ch.writeUInt16LE(ex.length, 30);
  const corpo = Buffer.concat([lh, nome, ex, dados]); const cdb = Buffer.concat([ch, nome, ex]);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(corpo.length, 16);
  const grande = path.join(dir, 'grande.zip'); writeFileSync(grande, Buffer.concat([corpo, cdb, e]));
  const ent = (await P.entradasDoZip(grande))[0];
  assert.ok(claro.length > 3 * 65536, 'atravessa vários pedaços de leitura');
  const saida = path.join(dir, 'grande-interno.zip');
  await P.decifrarEntradaParaArquivo(grande, ent, senha, saida, 50 * 1048576);
  assert.ok(readFileSync(saida).equals(claro), 'decifrado em fluxo igual ao original');
}

// recusa do ERP vira orientação; limite de tempo próprio
assert.match(explicarRecusa('java.lang.NullPointerException'), /interna do ERP.*server\.log/s);
assert.doesNotMatch(explicarRecusa('CORE_E00156 outra coisa'), /interna do ERP/);
assert.ok(LOG_TIMEOUT_MS >= 60000, 'limite do log maior que o geral de 20 s');
assert.equal(LOG_TIMEOUT_MS, 280000, 'padrão de 280 s (produção monta o pacote em ~133 s)');
const { callOptionsFor, LONG_TOOL_TIMEOUT_MS } = await import('../core/tool-timeouts.js');
assert.deepEqual(callOptionsFor('mge_servidor_log'), { timeout: LONG_TOOL_TIMEOUT_MS }, 'gateway não corta o log nos 60 s do SDK');
assert.ok(LOG_TIMEOUT_MS < LONG_TOOL_TIMEOUT_MS, 'limite da tool abaixo do prazo do gateway');
assert.equal(callOptionsFor('mge_dbexplorer_query'), undefined, 'demais tools seguem o padrão do SDK');
console.log('servidor-log: ok');
