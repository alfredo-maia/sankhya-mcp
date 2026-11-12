import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'sankhya-upload-test-'));
process.env.INFISICAL_CLIENT_ID = '';
process.env.INFISICAL_CLIENT_SECRET = '';
process.env.SANKHYA_TARGET = 'SOCIAL';
process.env.SANKHYA_MGE_PASS = 'test-only';
process.env.SANKHYA_ALLOW_WRITE = 'true';
process.env.SANKHYA_LOG_PATH = path.join(dir, 'audit.log');
try {
    const { default: tools } = await import('../tools/modulo-java.js');
    const { log } = await import('../core/config.js');
    const handler = tools[0].handler;
    const bytes = Buffer.from('PK\x03\x04fixture');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const args = { codJar: 1, codModulo: 2, conteudoBase64: bytes.toString('base64'), nomeArquivo: 'fixture.jar', sha256Esperado: sha256 };
    const dry = JSON.parse((await handler(args)).content[0].text);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.wouldSend.sha256, sha256);
    assert.equal(dry.wouldSend.bytes, bytes.length);
    for (const invalid of [
        { ...args, sha256Esperado: '0'.repeat(64), confirm: true },
        { ...args, conteudoBase64: '!!!!' },
        { ...args, nomeArquivo: '../bad.jar' },
        { ...args, caminhoArquivoLocal: '/tmp/a' },
        { codJar: 1, codModulo: 2 },
        { ...args, conteudoBase64: Buffer.alloc(25 * 1024 * 1024 + 1).toString('base64') },
        { ...args, conteudoBase64: 'Zh==' }
    ]) assert.equal((await handler(invalid)).isError, true);
    const file = path.join(dir, 'fixture.jar');
    writeFileSync(file, bytes);
    const local = JSON.parse((await handler({ codJar: 1, codModulo: 2, caminhoArquivoLocal: file, sha256Esperado: sha256 })).content[0].text);
    assert.equal(local.dryRun, true);
    assert.equal(local.wouldSend.sha256, sha256);
    const missing = await handler({ codJar: 1, codModulo: 2, caminhoArquivoLocal: path.join(dir, 'missing.jar') });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /conteudoBase64/);
    assert.match(missing.content[0].text, /Não tente adivinhar/);
    assert.match(tools[0].definition.description, /ARQUIVO NO CLIENTE/);
    const invalidBase64 = await handler({ ...args, conteudoBase64: '!!!!' });
    assert.match(invalidBase64.content[0].text, /ALERTA_UPLOAD_JAR.*Base64 inválido/);
    assert.match(invalidBase64.content[0].text, /bytes originais/);
    const badHash = await handler({ ...args, sha256Esperado: '0'.repeat(64) });
    assert.match(badHash.content[0].text, /compare com o hash aprovado/);
    // Replace all HTTP sends: exercise remediation without contacting any ERP.
    const { default: axios } = await import('axios');
    const { setCachedSession } = await import('../core/session.js');
    setCachedSession({ jsessionid: 'synthetic-test-session', obtainedAt: Date.now() });
    const originalPost = axios.post;
    try {
        const finish = '<script>if(true){var toEval="";} window.close();</script>';
        let sent = [];
        axios.post = async (url, payload, options) => {
            sent.push({ url, payload, options });
            if (url.includes('sessionUpload.mge')) {
                assert.match(url, /fitem=S/);
                assert.ok(payload.getBuffer().includes(bytes));
                // A concurrent login must not change the session used by the save.
                setCachedSession({ jsessionid: 'different-session', obtainedAt: Date.now() });
                return { status: 200, data: finish };
            }
            assert.match(url, /serviceName=DatasetSP.save/);
            assert.equal(options.headers.Cookie, 'JSESSIONID=synthetic-test-session');
            assert.match(url, /mgeSession=synthetic-test-session/);
            assert.equal(payload.requestBody.records[0].values['2'], 'fixture.jar');
            const key = new URL(sent[0].url).searchParams.get('sessionkey');
            assert.equal(payload.requestBody.records[0].values['3'], `$file.session.key{${key}}`);
            assert.deepEqual(payload.requestBody.records[0].pk, { CODJAR: '1', CODMODULO: '2' });
            return { data: { status: '1' } };
        };
        const success = await handler({ ...args, confirm: true });
        assert.ok(!success.isError, JSON.stringify(success));
        assert.equal(sent.length, 2);
        for (const html of ['<html>login</html>', '<p class="errorMSG">Falha</p>' + finish, '<html>upload form</html>']) {
            sent = [];
            axios.post = async (...params) => { sent.push(params); return { status: 200, data: html }; };
            assert.equal((await handler({ ...args, confirm: true })).isError, true);
            assert.equal(sent.length, 1, 'Must not save after unconfirmed upload');
        }
        sent = [];
        axios.post = async (url) => {
            sent.push(url);
            return { status: 200, data: url.includes('sessionUpload') ? finish : { status: '3', statusMessage: 'Sessão expirada' } };
        };
        assert.equal((await handler({ ...args, confirm: true })).isError, true);
        assert.equal(sent.length, 2, 'Must not re-login or retry save with a new session');
        for (const [status, expected] of [[413, /proxy.*dividido/], [401, /Environment/], [403, /Environment/], [undefined, /antes de decidir se pode repetir/]]) {
            axios.post = async () => { throw Object.assign(new Error('synthetic failure'), { response: status ? { status } : undefined }); };
            const failed = await handler({ ...args, confirm: true });
            assert.equal(failed.isError, true);
            assert.match(failed.content[0].text, /ALERTA_UPLOAD_JAR/);
            assert.match(failed.content[0].text, expected);
            assert.match(failed.content[0].text, /não há confirmação de conclusão/);
        }
    } finally { axios.post = originalPost; }
    log({ args });
    const audit = readFileSync(process.env.SANKHYA_LOG_PATH, 'utf8');
    assert.ok(!audit.includes(args.conteudoBase64));
    assert.ok(audit.includes('[conteúdo binário omitido]'));
    console.log('OK: base64/local dry-run, hash, invalid inputs and log redaction. No ERP requests.');
} finally {
    rmSync(dir, { recursive: true, force: true });
}
