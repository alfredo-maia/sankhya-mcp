// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'buttons-dmexe-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_PROFILE: '', SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true', SANKHYA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_LOG_PATH: path.join(dir, 'audit.log') });
const { default: axios } = await import('axios');
const original = axios.post;
try {
    const { planButtonCreate } = await import('../core/button-write.js');
    const { default: buttons } = await import('../tools/botoes.js');
    const { setCachedSession } = await import('../core/session.js');
    const tool = buttons.find(tool => tool.definition.name === 'mge_dd_criar_botao');
    const data = result => JSON.parse(result.content[0].text);
    const xml = '<actionConfig><javaCall codModulo="42" className="br.test.Botao" entityName="Produto" refreshType="NONE" txManual="false"/></actionConfig>';
    const args = { nomeInstancia: 'Produto', descricao: "Ação d'exemplo", tipo: 'RJ', actionConfigXml: xml, controlaAcesso: false };
    const plan = planButtonCreate(args);
    assert.match(plan.plsql, /STP_KEYGEN_TGFNUM\('TSIBTA', 1, 'TSIBTA', 'IDBTNACAO', 0, v_botao\)/);
    assert.match(plan.plsql, /LOCK TABLE TSIBTA IN EXCLUSIVE MODE NOWAIT/);
    assert.match(plan.plsql, /INSERT INTO TSIBTA/);
    assert.match(plan.plsql, /SYS.XMLTYPE/);
    assert.match(plan.plsql, /entityName VARCHAR2\(200\) PATH '@entityName'/);
    assert.doesNotMatch(plan.plsql, /MAX\(IDBTNACAO\)/i);
    assert.equal(plan.fields.CONTROLAACESSO, 'N');
    assert.equal(plan.fields.CONFIG, xml);
    assert.equal(planButtonCreate({ ...args, controlaAcesso: undefined }).fields.CONTROLAACESSO, 'S');
    assert.ok(!plan.lookupSql.includes(args.descricao), 'texto com apóstrofo deve ser codificado em literal seguro');
    const inst = args.nomeInstancia;
    for (const [tipo, config] of [['SC',`<runScript entityName="${inst}" refreshType="SEL" txManual="false"><![CDATA[if (x < 1) x++;]]></runScript>`],
        ['SP',`<dbCall name="PROC_TESTE" rootEntity="${inst}" refreshType="SEL" txManual="false"/>`], ['LC','<laucher resourceID="br.test.Tela"/>']]) {
        assert.ok(planButtonCreate({ ...args, tipo, actionConfigXml: '<actionConfig>'+config+'</actionConfig>' }).plsql);
    }
    // SC sem runScript@entityName e SP sem dbCall@rootEntity gravam, mas o ERP responde "Erro interno."
    // em toda execução (Social homologação, 2026-11-30): recusar antes de gravar, com o formato certo.
    for (const [tipo, config, attr] of [['SC','<runScript><![CDATA[x]]></runScript>','entityName'], ['SP','<dbCall name="PROC_TESTE"/>','rootEntity']]) {
        assert.throws(() => planButtonCreate({ ...args, tipo, actionConfigXml: '<actionConfig>'+config+'</actionConfig>' }),
            new RegExp(`exige o atributo ${attr}.*Erro interno.*${attr}="${inst}"`));
    }
    assert.throws(() => planButtonCreate({ ...args, tipo: 'SC', actionConfigXml: '<actionConfig><runScript entityName="Outra"><![CDATA[x]]></runScript></actionConfig>' }), /difere da instância/);
    assert.throws(() => planButtonCreate({ ...args, tipo: 'SP', actionConfigXml: '<actionConfig><dbCall name="P" rootEntity="Outra"/></actionConfig>' }), /difere da instância/);
    assert.throws(() => planButtonCreate({ ...args, tipo: 'SP', actionConfigXml: '<actionConfig><runScript entityName="x"/></actionConfig>' }), /exige <dbCall>/);
    assert.match(planButtonCreate({ ...args, tipo: 'SP', actionConfigXml: `<actionConfig><dbCall name="P" rootEntity="${inst}"/></actionConfig>` }).plsql, /@rootEntity/);
    for (const changes of [{ controlaAcesso: 'false' }, { descricao: '' }, { tipo: 'XX' },
        { actionConfigXml: '<eventConfig/>' }, { actionConfigXml: '<actionConfig><!DOCTYPE bad></actionConfig>' }]) {
        assert.throws(() => planButtonCreate({ ...args, ...changes }));
    }
    let calls = [], mode = 'ok';
    const reset = () => { calls = []; mode = 'ok'; setCachedSession({ jsessionid: 'test-only', obtainedAt: Date.now() }); };
    axios.post = async (url, payload) => {
        if (String(url).includes('CRUDServiceProvider.saveRecord')) {
            assert.equal(payload.requestBody.dataSet.rootEntity, 'DMEXE', 'não grava BotaoAcao pelo CRUD nativo');
            const sql = payload.requestBody.dataSet.dataRow.localFields.PLSQL.$;
            assert.match(sql, /INSERT INTO TSIBTA/);
            assert.match(sql, /STP_KEYGEN_TGFNUM/);
            calls.push('DMEXE');
            if (mode === 'timeout') throw Object.assign(new Error('Timeout após commit simulado'), { code: 'ECONNABORTED' });
            return { data: { status: mode === 'denied' ? '0' : '1', statusMessage: mode === 'denied' ? 'recusado' : undefined } };
        }
        if (String(url).includes('DbExplorerSP.executeQuery')) {
            calls.push('LOOKUP'); assert.match(payload.requestBody.sql, /SELECT IDBTNACAO FROM TSIBTA/);
            return { data: { status: '1', responseBody: { rows: mode === 'lookup-missing' ? [] : [[701]] } } };
        }
        assert.ok(String(url).includes('TelasAdicionais.restartEntity'), 'nenhuma outra operação de escrita/execução deve ocorrer');
        calls.push('RESTART');
        return { data: `<serviceResponse status="${mode === 'restart-failed' ? 0 : 1}"/>` };
    };
    reset();
    const dry = data(await tool.handler({ ...args, confirm: false }));
    assert.equal(dry.dryRun, true); assert.equal(dry.wouldSend.via, 'DMEXE');
    assert.equal(dry.wouldSend.fields.CONFIG, xml); assert.deepEqual(calls, []);
    assert.equal((await tool.handler({ ...args, controlaAcesso: 'N', confirm: true })).isError, true);
    assert.deepEqual(calls, []);
    const saved = await tool.handler({ ...args, confirm: true });
    assert.ok(!saved.isError, JSON.stringify(saved));
    assert.equal(data(saved).gravadoNoBanco, true); assert.equal(data(saved).idBtnAcao, 701);
    assert.equal(data(saved).validacaoFuncionalConfirmada, false);
    assert.deepEqual(calls, ['DMEXE', 'LOOKUP', 'RESTART']);
    for (const failure of ['lookup-missing', 'restart-failed']) {
        reset(); mode = failure;
        const result = await tool.handler({ ...args, confirm: true });
        assert.equal(result.isError, true); assert.equal(data(result).gravadoNoBanco, true);
        assert.equal(data(result).naoRepetirGravacao, true);
        assert.equal(calls.filter(call => call === 'DMEXE').length, 1);
        if (failure === 'lookup-missing') assert.equal(data(result).idBtnAcao, null);
    }
    for (const failure of ['timeout', 'denied']) {
        reset(); mode = failure;
        const result = await tool.handler({ ...args, confirm: true });
        assert.equal(result.isError, true); assert.equal(data(result).gravadoNoBanco, null);
        assert.equal(data(result).naoRepetirGravacao, true);
        assert.deepEqual(calls, ['DMEXE'], 'sem retry ou fallback de gravação');
    }
    console.log('OK: criação de botão via DMEXE, chave nativa, XML cru, quatro tipos, dry-run, conferência e falhas parciais; ERP simulado.');
} finally { axios.post = original; rmSync(dir, { recursive: true, force: true }); }
