// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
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
// Um login simulado grava cookies: nunca no arquivo real do ERP.
process.env.SANKHYA_COOKIES_PATH = path.join(dir, 'cookies.json');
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
        { ...args, conteudoBase64: 'Zh==' },
        { ...args, conteudoBase64: '' },
        { ...args, codJar: '1 OR 1=1' }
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
        let sent = [];
        axios.post = async (url, payload) => {
            if (String(url).includes('DbExplorerSP.executeQuery')) return { data: { status: '1', responseBody: { rows: [] } } };
            sent.push({ url, payload });
            assert.match(url, /serviceName=CRUDServiceProvider.saveRecord/);
            assert.equal(payload.requestBody.dataSet.rootEntity, 'DMEXE');
            const fields = payload.requestBody.dataSet.dataRow.localFields;
            assert.deepEqual(fields.TIPO, { $: 'U' });
            assert.deepEqual(fields.EXECUTAR, { $: 'S' });
            const plsql = fields.PLSQL.$;
            assert.match(plsql, /UPDATE TSIJAR.*CODMODULO = 2 AND CODJAR = 1/);
            assert.match(plsql, /INSERT INTO TSIJAR/);
            assert.ok(!plsql.includes('$file.session.key'));
            assert.ok(!plsql.includes(args.conteudoBase64));
            assert.match(plsql, new RegExp(bytes.toString('hex')));
            // O ERP pode ecoar a requisição: nenhum PLSQL/binário sai no resultado MCP.
            return { data: { status: '1', responseBody: { PLSQL: { $: plsql } } } };
        };
        const success = await handler({ ...args, confirm: true });
        assert.ok(!success.isError, JSON.stringify(success));
        assert.equal(sent.length, 1, 'uma única chamada DMEXE; nenhum multipart/DatasetSP');
        const result = JSON.parse(success.content[0].text);
        assert.equal(result.via, 'DMEXE');
        assert.equal(result.gravadoNoBanco, true);
        assert.equal(result.ativacaoRuntimeConfirmada, false);
        assert.equal(result.conferenciaNoBanco.hashDoBlobVerificado, false);
        assert.ok(!success.content[0].text.includes(bytes.toString('hex')));
        for (const data of [{ status: '0', statusMessage: 'ponte indisponivel' }, { status: '3', statusMessage: 'Sessão expirada' }, '<html>login</html>', {}]) {
            sent = [];
            axios.post = async (url, payload) => { sent.push({ url, payload }); return { data }; };
            const failed = await handler({ ...args, confirm: true });
            assert.equal(failed.isError, true);
            assert.equal(sent.length, 1, 'erro/sessão expirada não repete escrita ou login');
            assert.match(failed.content[0].text, /ALERTA_UPLOAD_JAR/);
            assert.match(failed.content[0].text, /não há confirmação de conclusão/);
        }
        for (const [status, expected] of [[413, /proxy.*DMEXE/i], [401, /Environment/], [403, /Environment/], [undefined, /antes de decidir se pode repetir/]]) {
            let count = 0;
            axios.post = async () => { count++; throw Object.assign(new Error('synthetic failure'), { response: status ? { status } : undefined }); };
            const failed = await handler({ ...args, confirm: true });
            assert.equal(failed.isError, true);
            assert.equal(count, 1, 'falhas HTTP/timeouts não repetem a escrita');
            assert.match(failed.content[0].text, expected);
        }
    } finally { axios.post = originalPost; }
    log({ args });
    const audit = readFileSync(process.env.SANKHYA_LOG_PATH, 'utf8');
    assert.ok(!audit.includes(args.conteudoBase64));
    assert.ok(audit.includes('[conteúdo binário omitido]'));
    console.log('OK: DMEXE single-call write, failures without retry, base64/local dry-run, hash and log redaction. No ERP requests.');
} finally {
    rmSync(dir, { recursive: true, force: true });
}
