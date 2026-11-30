// Validador local do JAR (java ArchiveChecks) antes do upload gerenciado.
// O validador roda NO GATEWAY, não no ERP. Sem java na imagem do MCP, todo upload
// parava em "JAR inválido ou validador Java indisponível" e o diagnóstico ia para
// o servidor do ERP. A mensagem agora separa: java ausente / timeout / JAR recusado.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(path.join(tmpdir(), 'jar-validator-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'perfil-a', SANKHYA_MGE_PASS: 'test-only',
    SANKHYA_ALLOW_WRITE: 'true', SANKHYA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_MODULE_ACTIVATION_CONFIG: path.join(dir, 'none.json') });
const { validatorFailure } = await import('../core/module-activation.js');
const run = promisify(execFile);
const failureOf = async (cmd, args) => { try { await run(cmd, args, { timeout: 30000 }); return null; } catch (e) { return e; } };

// 1) java ausente no servidor do MCP (o caso real do container): ENOENT
{
    const err = await failureOf('/nao/existe/java', ['-version']);
    assert.equal(err.code, 'ENOENT');
    const msg = validatorFailure(err, '/nao/existe/java');
    assert.match(msg, /indisponível no servidor do MCP/);
    assert.match(msg, /não no ERP/);
    assert.match(msg, /SANKHYA_ACTIVATOR_JAVA/);
    assert.match(msg, /Nenhuma gravação enviada ao ERP/);
    assert.doesNotMatch(msg, /JAR recusado/);
}

// 2) timeout do validador
assert.match(validatorFailure({ killed: true, signal: 'SIGTERM' }), /não respondeu em 30 s/);

// 3) JAR recusado: o motivo real do ArchiveChecks aparece (java real, como no CI)
{
    const root = fileURLToPath(new URL('../', import.meta.url));
    const validator = path.join(root, 'erp-activator/artifacts/1.1.1/dm-mcp-module-activator-1.1.1.jar');
    const corrupted = path.join(dir, 'corrompido.jar');
    writeFileSync(corrupted, readFileSync(validator).subarray(0, 4000));
    const err = await failureOf('java', ['-cp', validator, 'br.com.dm.sankhya.mcp.ArchiveChecks', corrupted, 'br.exemplo.Classe']);
    assert.ok(err, 'JAR corrompido deve ser recusado');
    const msg = validatorFailure(err);
    assert.match(msg, /^JAR recusado pelo validador \(ZIP\/CRC\/classes\): \S/);
    assert.doesNotMatch(msg, /indisponível/);

    // o próprio JAR do ativador como candidato: trava do validador, com o motivo dela
    const own = path.join(dir, 'ativador.jar');
    writeFileSync(own, readFileSync(validator));
    const err2 = await failureOf('java', ['-cp', validator, 'br.com.dm.sankhya.mcp.ArchiveChecks', own, 'br.com.dm.sankhya.mcp.ArchiveChecks']);
    assert.match(validatorFailure(err2), /nao pode atualizar seu proprio modulo/);
}

// 4) stderr sem "Exception": usa a primeira linha; sem nada: código de saída
assert.match(validatorFailure({ code: 1, stderr: '\n  falhou feio\nmais\n' }), /: falhou feio\./);
assert.match(validatorFailure({ code: 3, stderr: '' }), /saída 3/);

console.log('jar-validator: ok');

// 5) versão das classes: o ERP roda Java 8 (major 52). Monta JARs mínimos (stored).
{
    const { classVersionViolations, ERP_MAX_CLASS_MAJOR } = await import('../core/module-activation.js');
    const { default: zlib } = await import('node:zlib');
    const klass = (major) => Buffer.concat([Buffer.from([0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, major]), Buffer.alloc(8)]);
    function zip(entries) {
        const locals = [], centrals = []; let offset = 0;
        for (const [name, data] of entries) {
            const n = Buffer.from(name), crc = zlib.crc32(data);
            const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14);
            lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
            const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16);
            ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
            locals.push(lh, n, data); centrals.push(ch, n); offset += 30 + n.length + data.length;
        }
        const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
        eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
        return Buffer.concat([...locals, cd, eocd]);
    }
    assert.equal(ERP_MAX_CLASS_MAJOR, 52);
    assert.deepEqual(classVersionViolations(zip([['br/a/Ok.class', klass(52)], ['br/a/Velha.class', klass(50)], ['README.txt', Buffer.from('x')]])), []);
    assert.deepEqual(classVersionViolations(zip([['br/a/Ok.class', klass(52)], ['br/a/Nova.class', klass(61)]])), [{ name: 'br/a/Nova.class', major: 61 }]);
    // multi-release e module-info não são carregados pelo Java 8
    assert.deepEqual(classVersionViolations(zip([['br/a/Ok.class', klass(52)], ['META-INF/versions/11/br/a/Ok.class', klass(55)], ['module-info.class', klass(53)]])), []);
    // .class sem cabeçalho válido
    assert.deepEqual(classVersionViolations(zip([['br/a/Lixo.class', Buffer.from('nao e classe')]])), [{ name: 'br/a/Lixo.class', major: null }]);
    // o validador real do projeto é Java 8
    const root = fileURLToPath(new URL('../', import.meta.url));
    assert.deepEqual(classVersionViolations(readFileSync(path.join(root, 'erp-activator/artifacts/1.1.1/dm-mcp-module-activator-1.1.1.jar'))), []);
}
console.log('jar-validator (versão de classe): ok');
