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

const { extrairNomeArquivo, filtrarLog, mascarar, RESOURCE_ID, abrirPacoteProtegido, explicarRecusa, LOG_TIMEOUT_MS } = await import('../tools/servidor-log.js');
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

// janela + stack trace acompanha a linha de timestamp
const texto = [
  '2026-11-11 12:31:00,000 INFO  antes',
  '2026-11-11 12:32:24,325 ERROR ArquivoModulo falhou',
  '\tat br.com.X.y(X.java:10)',
  'Caused by: CARuntimeException',
  '2026-11-11 12:40:00,000 INFO  depois'
].join('\n');
const j = filtrarLog(texto, { inicio: '12:32:00', fim: '12:33:00' });
assert.equal(j.total, 3);
assert.ok(j.linhas[1].includes('X.java'));
assert.equal(filtrarLog(texto, { inicio: '2026-11-12 00:00:00' }).total, 0);
assert.equal(filtrarLog(texto, { contem: 'caused' }).total, 1);
assert.equal(filtrarLog(texto, { maxLinhas: 2 }).linhas.length, 2);
assert.match(filtrarLog(texto, { maxLinhas: 1 }).linhas[0], /depois/, 'sem janela devolve as últimas');

// zip sintético: só *.log sai; mge-ds.xml nunca
const { readZipEntries } = await import('../core/construtor-telas.js');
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
const z = zip({ 'server.log': texto, 'mge-ds.xml': '<password>SEGREDO</password>' });
assert.equal(readZipEntries(z).get('server.log').toString(), texto);

// pacote de verdade do 4.36 com Proteção Avançada de Dados (zip4j, AES-256)
const { readFileSync } = await import('node:fs');
const protegido = readFileSync(new URL('./fixtures/servidor-log/server.log_20261211155500_logWithPass.zip', import.meta.url));
const interno = abrirPacoteProtegido(protegido, 'Tst_s3nha-ALEATORIA_09');
const ent = readZipEntries(interno);
assert.match(ent.get('server.log').toString(), /linha protegida/);
assert.ok(ent.has('mge-ds.xml'), 'o ZIP interno é o pacote original');
assert.match(mascarar(ent.get('server.log').toString()), /password=\*\*\*/);
assert.throws(() => abrirPacoteProtegido(protegido, 'senha-errada'), /não confere/);
const adulterado = Buffer.from(protegido); adulterado[120] ^= 0xff;
assert.throws(() => abrirPacoteProtegido(adulterado, 'Tst_s3nha-ALEATORIA_09'), /corrompido|não confere|inválido/);
assert.equal(abrirPacoteProtegido(z, 'qualquer'), z, 'ZIP sem senha passa direto');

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
