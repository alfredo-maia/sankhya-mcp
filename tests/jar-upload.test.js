// Link de uso único para upload de JAR (core/jar-upload.js), sem gateway.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createJarUploadStore, withUploadIdArg, prepareToolDef, uploadUrl, PREPARE_TOOL } from '../core/jar-upload.js';
import { MAX_JAR_BYTES } from '../core/upload-limits.js';

const bytes = Buffer.from('PK\x03\x04 jar sintético');
const sha = createHash('sha256').update(bytes).digest('hex');
const base = { owner: 'sessao-1', clientKey: 'portal:social:write', clientName: 'Social', codModulo: 266, codJar: 1, nomeArquivo: 'modulo.jar', sha256Esperado: sha.toUpperCase() };
let clock = 1_000;
const store = createJarUploadStore({ ttlMs: 60_000, now: () => clock });

// Validação do preparo.
assert.equal(store.prepare({ ...base, codJar: 0 }).ok, false);
assert.equal(store.prepare({ ...base, nomeArquivo: '../x.jar' }).ok, false);
assert.equal(store.prepare({ ...base, nomeArquivo: 'x.zip' }).ok, false);
assert.equal(store.prepare({ ...base, sha256Esperado: sha.slice(0, 10) }).ok, false);

// Fluxo feliz: preparo → envio → troca uploadId pelos bytes.
const prep = store.prepare(base);
assert.ok(prep.ok && prep.uploadId.startsWith('jarup_') && prep.secret.length >= 40);
assert.equal(uploadUrl('https://gw.example/', prep.secret), `https://gw.example/upload/jar/${prep.secret}`);
const call = { uploadId: prep.uploadId, codModulo: 266, codJar: 1, classesEsperadas: ['br.x.A'] };
assert.match(store.resolveArgs(call, base).text, /ainda não foi enviado/);
assert.equal(store.beginReceive('segredo-errado').status, 404);
const begun = store.beginReceive(prep.secret);
assert.ok(begun.slot);
assert.equal(store.beginReceive(prep.secret).status, 409, 'envio concorrente recusado');
const done = store.finishReceive(begun.slot, bytes);
assert.equal(done.status, 200);
assert.equal(done.body.sha256, sha);
assert.equal(store.beginReceive(prep.secret).status, 404, 'link de uso único');

assert.match(store.resolveArgs(call, { ...base, owner: 'outra-sessao' }).text, /outra sessão/);
assert.match(store.resolveArgs(call, { ...base, clientKey: 'portal:zapi:write' }).text, /cliente Social/);
assert.match(store.resolveArgs({ ...call, codJar: 2 }, base).text, /diferem/);
assert.match(store.resolveArgs({ ...call, sha256Esperado: 'a'.repeat(64) }, base).text, /difere/);
assert.match(store.resolveArgs({ ...call, conteudoBase64: 'AA==' }, base).text, /não informe/);
const resolved = store.resolveArgs({ ...call, confirm: false }, base);
assert.ok(resolved.ok);
assert.equal(resolved.args.uploadId, undefined);
assert.equal(Buffer.from(resolved.args.conteudoBase64, 'base64').equals(bytes), true);
assert.equal(resolved.args.nomeArquivo, 'modulo.jar');
assert.equal(resolved.args.sha256Esperado, sha);
assert.deepEqual(resolved.args.classesEsperadas, ['br.x.A']);
assert.ok(store.resolveArgs(call, base).ok, 'dry-run não consome: o confirm reaproveita os bytes');
store.consume(prep.uploadId);
assert.equal(store.resolveArgs(call, base).ok, false, 'consumido após confirm');

// Hash divergente consome o link e não guarda nada.
const bad = store.prepare(base);
const badBegin = store.beginReceive(bad.secret);
const badDone = store.finishReceive(badBegin.slot, Buffer.from('outro arquivo'));
assert.equal(badDone.status, 422);
assert.equal(store.beginReceive(bad.secret).status, 404);
assert.equal(store.resolveArgs({ ...call, uploadId: bad.uploadId }, base).ok, false);

// Corpo vazio e arquivo grande.
const empty = store.prepare(base);
assert.equal(store.finishReceive(store.beginReceive(empty.secret).slot, Buffer.alloc(0)).status, 400);
const big = store.prepare(base);
assert.equal(store.finishReceive(store.beginReceive(big.secret).slot, Buffer.alloc(MAX_JAR_BYTES + 1)).status, 413);

// Expiração, novo preparo substitui o anterior e fechamento da sessão.
const old = store.prepare(base);
const replaced = store.prepare(base);
assert.equal(store.beginReceive(old.secret).status, 404, 'preparo novo do mesmo JAR invalida o anterior');
clock += 60_001;
assert.equal(store.beginReceive(replaced.secret).status, 404, 'expirado');
const owned = store.prepare(base);
store.dropOwner('sessao-1');
assert.equal(store.beginReceive(owned.secret).status, 404, 'sessão fechada descarta os slots');
assert.equal(store.size(), 0);

// Limite de slots.
const small = createJarUploadStore({ maxSlots: 1 });
assert.ok(small.prepare(base).ok);
assert.match(small.prepare({ ...base, codJar: 2 }).text, /muitos envios/);

// Schemas.
const upload = withUploadIdArg({ name: 'mge_modulo_upload_jar', description: 'x', inputSchema: { type: 'object', properties: {}, oneOf: [{ required: ['conteudoBase64', 'nomeArquivo'] }] } });
assert.ok(upload.inputSchema.properties.uploadId);
assert.equal(upload.inputSchema.oneOf.length, 2);
assert.equal(withUploadIdArg({ name: 'outra', inputSchema: {} }).inputSchema.properties, undefined);
assert.equal(prepareToolDef().name, PREPARE_TOOL);

console.log('OK: link de uso único (validação, hash, uso único, sessão/cliente, expiração, consumo após confirm, schemas).');
