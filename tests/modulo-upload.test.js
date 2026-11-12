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
    // Consultas de apoio (existência do JAR e conferência pós-save) respondem sem entrar em `sent`.
    let jarExistenteNoErp = true;
    const dbMock = (url, payload) => {
        if (!String(url).includes('DbExplorerSP.executeQuery')) return null;
        const sql = payload?.requestBody?.sql || '';
        if (/COUNT\(\*\)/i.test(sql)) return { status: 200, data: { status: '1', responseBody: { rows: [[jarExistenteNoErp ? 1 : 0]] } } };
        return { status: 200, data: { status: '1', responseBody: { rows: [[1, bytes.length]] } } };
    };
    try {
        const finish = '<script>if(true){var toEval="";} window.close();</script>';
        let sent = [];
        axios.post = async (url, payload, options) => {
            const db = dbMock(url, payload); if (db) return db;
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
            axios.post = async (...params) => { const db = dbMock(params[0], params[1]); if (db) return db; sent.push(params); return { status: 200, data: html }; };
            assert.equal((await handler({ ...args, confirm: true })).isError, true);
            assert.ok(!sent.some(([url]) => String(url).includes('DatasetSP.save')), 'Must not save after unconfirmed upload');
        }
        sent = [];
        axios.post = async (url, payload) => {
            const db = dbMock(url, payload); if (db) return db;
            sent.push(url);
            return { status: 200, data: url.includes('sessionUpload') ? finish : { status: '3', statusMessage: 'Sessão expirada' } };
        };
        assert.equal((await handler({ ...args, confirm: true })).isError, true);
        // O login é revalidado (falha no mock), então o save não é repetido com outra sessão.
        assert.equal(sent.filter((u) => String(u).includes('DatasetSP.save')).length, 1, 'Must not retry save without a valid new session');
        // Sessão expirada: login obrigatório e revalidado; upload e save refeitos juntos na sessão nova.
        setCachedSession({ jsessionid: 'stale-session', obtainedAt: Date.now() });
        sent = [];
        axios.post = async (url, payload, options) => {
            const db = dbMock(url, payload); if (db) return db;
            if (String(url).includes('MobileLoginSP.login')) { sent.push({ login: true }); return { data: { status: '1', responseBody: { jsessionid: { $: 'fresh-session' } } } }; }
            sent.push({ url: String(url), cookie: options?.headers?.Cookie });
            if (String(url).includes('sessionUpload')) return { status: 200, data: options.headers.Cookie.includes('stale') ? '<html>login</html>' : finish };
            assert.match(options.headers.Cookie, /fresh-session/, 'save só com a sessão em que o upload foi confirmado');
            return { data: { status: '1' } };
        };
        const relogged = await handler({ ...args, confirm: true });
        assert.ok(!relogged.isError, JSON.stringify(relogged));
        assert.equal(sent.filter((x) => x.login).length, 1, 'refez o login uma vez');
        assert.equal(sent.filter((x) => x.url?.includes('DatasetSP.save')).length, 1);
        // JAR novo: corpo igual ao da tela (sem pk e sem CODJAR, com dataSetID) e conferência no banco.
        setCachedSession({ jsessionid: 'fresh-session', obtainedAt: Date.now() });
        jarExistenteNoErp = false;
        let corpoNovo;
        axios.post = async (url, payload) => {
            const db = dbMock(url, payload); if (db) return db;
            if (String(url).includes('sessionUpload')) return { status: 200, data: finish };
            corpoNovo = payload.requestBody;
            return { data: { status: '1' } };
        };
        const novoJar = await handler({ ...args, confirm: true });
        assert.ok(!novoJar.isError, JSON.stringify(novoJar));
        assert.equal(corpoNovo.dataSetID, '011');
        assert.equal(corpoNovo.records[0].pk, undefined, 'JAR novo não manda pk');
        assert.deepEqual(Object.keys(corpoNovo.records[0].values), ['2', '3']);
        assert.deepEqual(corpoNovo.records[0].foreignKey, { CODMODULO: '2' });
        const saidaNovo = JSON.parse(novoJar.content[0].text);
        assert.equal(saidaNovo.conferenciaNoBanco.ok, true);
        jarExistenteNoErp = true;
        // Recusa do ERP traz a mensagem real, não só a frase genérica.
        setCachedSession({ jsessionid: 'fresh-session', obtainedAt: Date.now() });
        axios.post = async (url, payload) => dbMock(url, payload) || ({ status: 200, data: String(url).includes('sessionUpload') ? finish : { status: '0', statusMessage: 'Tentativa de criar ArquivoModulo em chamada de api' } });
        const recusa = await handler({ ...args, confirm: true });
        assert.equal(recusa.isError, true);
        assert.match(recusa.content[0].text, /Tentativa de criar ArquivoModulo/);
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
