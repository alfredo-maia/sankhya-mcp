// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'entity-restart-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true',
    SANKHYA_BASE_URL: 'http://127.0.0.1:9', SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log') });

try {
    const { moduleEntitiesSql, restartEntities, RESTART_SERVICE } = await import('../core/entity-restart.js');
    const { default: axios } = await import('axios');
    const { setCachedSession } = await import('../core/session.js');
    const { default: crud } = await import('../tools/construtor-telas-crud.js');
    const { default: jars } = await import('../tools/modulo-java.js');
    const button = crud.find(t => t.definition.name === 'mge_tela_editar_botao').handler;
    const jar = jars[0].handler;
    const jarArgs = { codModulo: 42, codJar: 1, nomeArquivo: 'test.jar', conteudoBase64: Buffer.from('PK\x03\x04fixture').toString('base64'), confirm: true };
    const content = r => JSON.parse(r.content[0].text);
    const sql = moduleEntitiesSql(42);
    assert.match(sql, /B.CODMODULO = 42/);
    assert.match(sql, /SELECT E.NOMEINSTANCIA FROM TSIEVP/);
    assert.match(sql, /SELECT DISTINCT NOMEINSTANCIA/);
    // Exercise attribute matching: quotes, padding, whitespace and attribute order.
    const literal = sql.match(/REGEXP_LIKE\(B.CONFIG, '((?:''|[^'])*)', 'i'\)/)[1];
    const regex = new RegExp(literal.replace(/''/g, "'").replaceAll('[[:space:]]', '\\s'), 'i');
    for (const xml of ['<javaCall codModulo="42"/>', "<javaCall codModulo = '042'/>", '<javaCall\nclassName="X"\n codModulo="42"/>']) assert.ok(regex.test(xml), xml);
    for (const xml of ['<javaCall codModulo="420"/>', '<javaCall codModulo="142"/>', '<javaCall xcodModulo="42"/>', '<dbCall codModulo="42"/>', '<javaCall className="42"/>']) assert.ok(!regex.test(xml), xml);
    assert.throws(() => moduleEntitiesSql('42 OR 1=1'));

    const original = axios.post;
    let calls = [], rows = [], queryFailure = false, writeFailure = false, restartFailures = new Map();
    axios.post = async (url, body) => {
        calls.push({ url: String(url), body });
        if (String(url).includes('DbExplorerSP.executeQuery')) return { data: queryFailure
            ? { status: '0', statusMessage: 'Consulta indisponivel' }
            : { status: '1', responseBody: { rows } } };
        if (String(url).includes('CRUDServiceProvider.saveRecord')) return { data: writeFailure
            ? { status: '0', statusMessage: 'DMEXE falhou' }
            : { status: '1' } };
        assert.ok(String(url).includes(RESTART_SERVICE));
        const name = body.match(/<instancia nomeinst="([^"]*)"/)[1];
        if (restartFailures.has(name)) {
            const failure = restartFailures.get(name);
            if (failure instanceof Error) throw failure;
            return { data: failure };
        }
        return { data: '<serviceResponse status="1"><responseBody/></serviceResponse>' };
    };
    const names = () => calls.filter(c => c.url.includes(RESTART_SERVICE)).map(c => c.body.match(/nomeinst="([^"]*)"/)[1]);
    const writes = () => calls.filter(c => c.url.includes('CRUDServiceProvider.saveRecord'));
    const reset = () => { calls = []; rows = []; queryFailure = false; writeFailure = false; restartFailures = new Map(); setCachedSession({ jsessionid: 'test-session', obtainedAt: Date.now() }); };
    try {
        reset();
        await button({ idBtnAcao: 10, campos: { DESCRICAO: 'Novo nome' } });
        await jar({ ...jarArgs, confirm: false });
        assert.equal(calls.length, 0, 'dry-run não consulta vínculos nem reinicia entidades');

        reset(); rows = [['Produto']];
        const edited = await button({ idBtnAcao: 10, campos: { DESCRICAO: 'Novo nome' }, confirm: true });
        assert.ok(!edited.isError);
        assert.deepEqual(names(), ['Produto']);
        assert.equal(writes().length, 1);
        assert.ok(calls[0].url.includes('DbExplorerSP.executeQuery'));
        assert.ok(calls[1].url.includes('CRUDServiceProvider.saveRecord'));
        assert.equal(content(edited).reinicioEntidades.concluido, true);

        reset(); rows = [['Antiga']];
        await button({ idBtnAcao: 10, campos: { NOMEINSTANCIA: 'Nova' }, confirm: true });
        assert.deepEqual(names(), ['Antiga', 'Nova'], 'mudança de entidade recarrega origem e destino');
        reset(); rows = [['Produto']];
        await button({ idBtnAcao: 10, campos: { NOMEINSTANCIA: 'Produto' }, confirm: true });
        assert.deepEqual(names(), ['Produto']);

        reset(); queryFailure = true;
        assert.equal((await button({ idBtnAcao: 10, campos: { DESCRICAO: 'x' }, confirm: true })).isError, true);
        assert.equal(writes().length, 0, 'falha de descoberta antes da edição não grava');
        reset(); writeFailure = true; rows = [['Produto']];
        assert.equal((await button({ idBtnAcao: 10, campos: { DESCRICAO: 'x' }, confirm: true })).isError, true);
        assert.deepEqual(names(), [], 'DMEXE falhou: não reiniciar');
        reset(); rows = [['Produto']]; restartFailures.set('Produto', '<serviceResponse status="0"><statusMessage><![CDATA[Recarga recusada]]></statusMessage></serviceResponse>');
        const buttonPartial = await button({ idBtnAcao: 10, campos: { DESCRICAO: 'x' }, confirm: true });
        assert.equal(buttonPartial.isError, true);
        assert.equal(content(buttonPartial).gravadoNoBanco, true);
        assert.equal(content(buttonPartial).naoRepetirGravacao, true);
        assert.equal(writes().length, 1);

        reset(); rows = [['Produto'], ['AD_LOG'], ['Produto'], [null], [' AD_LOG ']];
        const uploaded = await jar(jarArgs);
        assert.ok(!uploaded.isError);
        assert.deepEqual(names(), ['Produto', 'AD_LOG']);
        assert.equal(writes().length, 1);
        assert.ok(calls[0].url.includes('CRUDServiceProvider.saveRecord'), 'reinício só após DMEXE confirmada');
        assert.match(calls[1].body.requestBody.sql, /TSIEVP/);
        assert.equal(content(uploaded).ativacaoRuntimeConfirmada, false, 'reiniciar entidade não comprova reload do class loader');
        reset();
        const noLinks = await jar(jarArgs);
        assert.ok(!noLinks.isError);
        assert.deepEqual(content(noLinks).reinicioEntidades.entidadesEncontradas, []);
        assert.deepEqual(names(), []);

        reset(); rows = [['A'], ['B'], ['C']]; restartFailures.set('B', new Error('Timeout'));
        const partial = await jar(jarArgs);
        assert.equal(partial.isError, true);
        assert.equal(content(partial).gravadoNoBanco, true);
        assert.deepEqual(content(partial).reinicioEntidades.reiniciadas, ['A', 'C']);
        assert.equal(content(partial).reinicioEntidades.falhas[0].nomeInstancia, 'B');
        assert.equal(content(partial).naoRepetirGravacao, true);
        assert.equal(writes().length, 1);
        assert.deepEqual(names(), ['A', 'B', 'C']);
        reset(); queryFailure = true;
        const discoveryFailure = await jar(jarArgs);
        assert.equal(discoveryFailure.isError, true);
        assert.equal(content(discoveryFailure).gravadoNoBanco, true);
        assert.match(content(discoveryFailure).reinicioEntidades.erroDescoberta, /vínculos/);
        assert.equal(writes().length, 1);
        reset(); writeFailure = true;
        assert.equal((await jar(jarArgs)).isError, true);
        assert.equal(calls.length, 1, 'falha no JAR não consulta/reinicia vínculos');

        // HTTP 200 sem confirmação não é reinício bem-sucedido. Sem relogin/retry.
        for (const failure of ['<html>login</html>', '<serviceResponse status="3"><statusMessage>Sessão expirada</statusMessage></serviceResponse>', { status: '0', statusMessage: 'Erro' }]) {
            reset(); restartFailures.set('Produto', failure);
            const r = await restartEntities(['Produto', 'Produto']);
            assert.equal(r.concluido, false);
            assert.deepEqual(names(), ['Produto']);
            assert.equal(calls.length, 1);
        }
        reset();
        const escaped = await restartEntities(['A&B"C']);
        assert.equal(escaped.concluido, true);
        assert.deepEqual(names(), ['A&amp;B&quot;C']);
    } finally { axios.post = original; }
    console.log('OK: linked entities, exact module matching, deduplication, moved button, dry-run, partial failures and no write retry. No ERP requests.');
} finally { rmSync(dir, { recursive: true, force: true }); }
