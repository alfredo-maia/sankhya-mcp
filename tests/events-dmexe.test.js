// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'events-dmexe-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true', SANKHYA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_MODULE_ACTIVATION_CONFIG: path.join(dir, 'activation.json') });
try {
    const { default: axios } = await import('axios');
    const { setCachedSession } = await import('../core/session.js');
    const { default: events } = await import('../tools/eventos.js');
    const { default: crud } = await import('../tools/construtor-telas-crud.js');
    const { planEventCreate, planEventUpdate } = await import('../core/event-write.js');
    const tool = name => [...events, ...crud].find(t => t.definition.name === name).handler;
    const content = r => JSON.parse(r.content[0].text);
    const cfg = '<eventConfig><javaCall codModulo="262" className="br.com.dm.social.listeners.TravaItemPixAgrupado" entityName="ItemNota"/></eventConfig>';
    const args = { nomeInstancia: 'ItemNota', descricao: "[PIX] Trava d'ação — módulo 262", tipo: 'RJ', configXml: cfg, ativo: false };
    const plan = planEventCreate({ NOMEINSTANCIA: args.nomeInstancia, DESCRICAO: args.descricao, TIPO: 'RJ', CONFIG: cfg, ATIVO: 'N' });
    assert.match(plan.plsql, /STP_KEYGEN_TGFNUM\('TSIEVP', 1, 'TSIEVP', 'NUEVENTO', 0, v_evento\)/);
    assert.match(plan.plsql, /INSERT INTO TSIEVP/);
    assert.match(plan.plsql, /LOCK TABLE TSIEVP IN EXCLUSIVE MODE NOWAIT/);
    assert.doesNotMatch(plan.plsql, /MAX\(NUEVENTO\)|UPDATE TSIEVP|UPDATE TSIJAR|\bCOMMIT\b|\bSAVEPOINT\b/);
    assert.ok(plan.plsql.includes(Buffer.from(cfg).toString('hex')));
    assert.ok(plan.plsql.indexOf('SYS.XMLTYPE(v_config)') < plan.plsql.indexOf('STP_KEYGEN_TGFNUM'));
    assert.match(plan.plsql, /FROM TSIMOD/);
    assert.match(plan.lookupSql, /DBMS_LOB.COMPARE\(CONFIG,/);
    const off = planEventUpdate(598, { ATIVO: 'N' }, 'ItemNota');
    assert.match(off.plsql, /WHERE NUEVENTO = 598/);
    assert.doesNotMatch(off.plsql, /SYS.XMLTYPE\(v_config\)/, 'desativar deve funcionar mesmo para configuração antiga inválida');
    const edited = planEventUpdate(598, { CONFIG: cfg, ATIVO: 'S' });
    assert.match(edited.plsql, /SYS.XMLTYPE\(v_config\)/);
    assert.throws(() => planEventUpdate('598 OR 1=1', { ATIVO: 'N' }));
    assert.throws(() => planEventUpdate(598, { CODMODULO: 262 }));
    assert.throws(() => planEventUpdate(598, { 'ATIVO = NULL WHERE 1=1 --': 'x' }));
    assert.throws(() => planEventUpdate(598, { CONFIG: Buffer.from(cfg).toString('base64') }));
    assert.throws(() => planEventUpdate(598, { CONFIG: '<eventConfig><!DOCTYPE x></eventConfig>' }));
    assert.throws(() => planEventUpdate(598, { ATIVO: true }));

    let calls = [], lookupFails = false, writeFails = false, restartFails = false, wrongAck = false, missingEvent = false;
    const original = axios.post;
    const reset = () => { calls = []; lookupFails = writeFails = restartFails = wrongAck = missingEvent = false; setCachedSession({ jsessionid: 'test-session', obtainedAt: Date.now() }); };
    const writes = () => calls.filter(c => c.kind === 'WRITE');
    axios.post = async (url, body) => {
        url = String(url);
        if (url.includes('DbExplorerSP.executeQuery')) {
            calls.push({ kind: 'READ', body });
            const sql = body.requestBody.sql;
            if (sql.startsWith('SELECT NOMEINSTANCIA')) return { data: { status: '1', responseBody: { rows: missingEvent ? [] : [['ItemNota', 'S']] } } };
            assert.match(sql, /SELECT NUEVENTO FROM TSIEVP/);
            return { data: lookupFails ? { status: '0' } : { status: '1', responseBody: { rows: [[901]] } } };
        }
        if (url.includes('CRUDServiceProvider.saveRecord')) {
            calls.push({ kind: 'WRITE', body });
            assert.equal(body.requestBody.dataSet.rootEntity, 'DMEXE');
            return { data: writeFails ? { status: '0', statusMessage: Buffer.from('Erro interno. Não autorizado.', 'latin1').toString('base64') } : { status: '1' } };
        }
        if (url.includes('TelasAdicionais.restartEntity')) {
            calls.push({ kind: 'RESTART', body });
            return { data: `<serviceResponse status="${restartFails ? 0 : 1}"/>` };
        }
        assert.ok(url.includes('ActionButtonsSP.executeJava'), 'sem login ou chamadas inesperadas: ' + url);
        calls.push({ kind: 'CACHE', body });
        const params = Object.fromEntries(body.requestBody.javaCall.params.param.map(p => [p.paramName, p.$]));
        assert.equal(params.OPERACAO, 'RESET_EVENTS');
        assert.equal(params.CODMODULO, undefined, 'reset não ativa/grava módulos');
        const names = params.ENTITIES.split(',');
        const reply = { protocol: 1, operation: 'RESET_EVENTS', node: 'A', cluster: true, expectedNodes: ['A','B'], completed: true,
            acknowledgements: Object.fromEntries(['A','B'].map(node => [node, { node, verified: true, entities: wrongAck && node === 'B' ? [] : names }])) };
        return { data: { status: '2', statusMessage: Buffer.from('DM_MCP_ACTIVATION_V1:' + JSON.stringify(reply)).toString('base64') } };
    };
    try {
        reset();
        for (const [name, input] of [
            ['mge_dd_criar_evento', args], ['mge_tela_editar_evento', { nuEvento: 598, campos: { CONFIG: cfg } }],
            ['mge_dd_ativar_desativar_evento', { nuEvento: 598, ativo: false }], ['mge_dd_reiniciar_cache_eventos', { nomeInstancia: 'ItemNota' }]
        ]) assert.equal(content(await tool(name)(input)).dryRun, true);
        assert.equal(calls.length, 0);
        const pending = await tool('mge_dd_criar_evento')({ ...args, confirm: true });
        assert.equal(pending.isError, true, 'sem Java não pode confirmar cache dos eventos');
        assert.equal(content(pending).gravadoNoBanco, true); assert.equal(content(pending).nuEvento, 901);
        assert.equal(content(pending).cacheEventos.confirmado, false); assert.equal(content(pending).naoRepetirGravacao, true);
        assert.equal(writes().length, 1);
        assert.ok(!calls.some(c => c.kind === 'CACHE'));
        writeFileSync(process.env.SANKHYA_MODULE_ACTIVATION_CONFIG, JSON.stringify({ stateDir: path.join(dir,'state'), clients: { SOCIAL: {
            enabled: true, baseUrl: 'http://127.0.0.1:9', actionId: 11, activatorModuleId: 99, masterEntity: 'ModuloAdicional', cluster: true, expectedNodes: ['A','B'] } } }));
        reset();
        const created = await tool('mge_dd_criar_evento')({ ...args, confirm: true });
        assert.ok(!created.isError, JSON.stringify(created)); assert.equal(content(created).nuEvento, 901);
        assert.equal(content(created).cacheEventos.confirmado, true); assert.equal(content(created).validacaoFuncionalConfirmada, false);
        assert.equal(writes().length, 1);
        reset();
        const updated = await tool('mge_tela_editar_evento')({ nuEvento: 598, campos: { CONFIG: cfg }, confirm: true });
        assert.ok(!updated.isError, JSON.stringify(updated)); assert.equal(content(updated).antes.nomeInstancia, 'ItemNota');
        assert.match(writes()[0].body.requestBody.dataSet.dataRow.localFields.PLSQL.$, /WHERE NUEVENTO = 598/);
        assert.ok(!writes()[0].body.requestBody.dataSet.dataRow.localFields.PLSQL.$.includes('597'));
        reset();
        const toggle = await tool('mge_dd_ativar_desativar_evento')({ nuEvento: 598, ativo: false, confirm: true });
        assert.ok(!toggle.isError); assert.equal(writes().length, 1);
        assert.match(writes()[0].body.requestBody.dataSet.dataRow.localFields.PLSQL.$, /UPDATE TSIEVP SET ATIVO/);
        reset();
        const moved = await tool('mge_tela_editar_evento')({ nuEvento: 598, campos: { NOMEINSTANCIA: 'Produto' }, confirm: true });
        assert.ok(!moved.isError); assert.deepEqual(content(moved).reinicioEntidades.entidadesEncontradas, ['ItemNota','Produto']);
        reset(); writeFails = true;
        const refused = await tool('mge_dd_criar_evento')({ ...args, confirm: true });
        assert.equal(refused.isError, true);
        assert.match(refused.content[0].text, /Erro interno\. Não autorizado/);
        assert.equal(calls.length, 1, 'recusa não pode causar consulta pós-save/reset/retry');
        reset(); missingEvent = true;
        assert.equal((await tool('mge_tela_editar_evento')({ nuEvento: 598, campos: { ATIVO: 'N' }, confirm: true })).isError, true);
        assert.equal(writes().length, 0);
        reset(); lookupFails = true;
        const noId = await tool('mge_dd_criar_evento')({ ...args, confirm: true });
        assert.equal(noId.isError, true); assert.equal(content(noId).gravadoNoBanco, true); assert.equal(content(noId).nuEvento, null); assert.equal(writes().length, 1);
        reset(); wrongAck = true;
        const wrong = await tool('mge_dd_ativar_desativar_evento')({ nuEvento: 598, ativo: true, confirm: true });
        assert.equal(wrong.isError, true); assert.equal(content(wrong).cacheEventos.confirmado, false);
        assert.equal(writes().length, 1);
        reset(); restartFails = true;
        assert.equal((await tool('mge_dd_criar_evento')({ ...args, confirm: true })).isError, true);
        assert.equal(writes().length, 1);
        reset();
        await tool('mge_dd_reiniciar_cache_eventos')({ nomeInstancia: 'ItemNota', confirm: true });
        assert.equal(writes().length, 0); assert.ok(calls.some(c => c.kind === 'CACHE'));
        reset();
        for (const input of [{ nuEvento: 598, ativo: 'false' }, { nuEvento: '598 OR 1=1', ativo: true }]) assert.equal((await tool('mge_dd_ativar_desativar_evento')({ ...input, confirm: true })).isError, true);
        assert.equal(calls.length, 0);
    } finally { axios.post = original; }
    console.log('OK: event create/update/toggle via DMEXE, native keygen, dry-run, XML guards, node ACKs, partial failures and cache-only recovery. No ERP requests.');
} finally { rmSync(dir, { recursive: true, force: true }); }
