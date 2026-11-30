// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'dmexe-test-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true',
    SANKHYA_BASE_URL: 'http://127.0.0.1:9', SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log') });

try {
    const { buildJarWrite, buildButtonUpdate, safeDmexeError } = await import('../core/dmexe.js');
    const { default: axios } = await import('axios');
    const { setCachedSession } = await import('../core/session.js');
    const { default: tools } = await import('../tools/construtor-telas-crud.js');
    const button = tools.find(t => t.definition.name === 'mge_tela_editar_botao');
    const original = axios.post;
    let calls = [];
    axios.post = async (...args) => { calls.push(args); throw new Error('HTTP inesperado'); };
    try {
        // Every byte, including NUL/high bytes, and a short final chunk survive.
        const bytes = Buffer.alloc(6017);
        for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
        const sql = buildJarWrite(bytes, { fileName: "módulo d'ação.jar", codModulo: 262, codJar: 3 });
        const chunks = [...sql.matchAll(/WRITEAPPEND\(v_arquivo, (\d+), HEXTORAW\('([a-f0-9]+)'\)\)/g)];
        assert.equal(chunks.length, 4);
        const decoded = chunks.map(([, amount, hex]) => {
            const raw = Buffer.from(hex, 'hex');
            assert.equal(raw.length, Number(amount));
            assert.ok(raw.length <= 2000);
            return raw;
        });
        assert.deepEqual(Buffer.concat(decoded), bytes);
        assert.match(sql, /FROM TSIMOD WHERE CODMODULO = 262 FOR UPDATE/);
        assert.match(sql, /WHERE CODMODULO = 262 AND CODJAR = 3/);
        assert.match(sql, /VALUES \(262, 3,/);
        assert.match(sql, /v_tamanho <> 6017/);
        assert.match(sql, /EXCEPTION WHEN OTHERS THEN[\s\S]*FREETEMPORARY[\s\S]*RAISE;/);
        assert.doesNotMatch(sql, /\bCOMMIT\b|\bSAVEPOINT\b|\bEXECUTE IMMEDIATE\b/);
        assert.throws(() => buildJarWrite(bytes, { fileName: 'x.jar', codModulo: '1 OR 1=1', codJar: 1 }));
        assert.throws(() => buildJarWrite(Buffer.alloc(0), { fileName: 'x.jar', codModulo: 1, codJar: 1 }));

        // CLOB chunks split on code points, never in the middle of UTF-8 bytes.
        const config = `<actionConfig><runScript entityName="Produto"><![CDATA[${"ação d'água 😀\n".repeat(900)}]]></runScript></actionConfig>`;
        const update = buildButtonUpdate(1037, { CONFIG: config, DESCRICAO: "d'ação", ORDEM: 0, CODMODULO: null });
        const text = [...update.matchAll(/v_text := UTL_I18N.RAW_TO_CHAR\(HEXTORAW\('([a-f0-9]+)'\), 'AL32UTF8'\)/g)]
            .map(([, hex]) => Buffer.from(hex, 'hex').toString('utf8')).join('');
        assert.equal(text, config);
        assert.match(update, /ORDEM = 0, CODMODULO = NULL WHERE IDBTNACAO = 1037/);
        assert.match(update, /SQL%ROWCOUNT <> 1/);
        assert.doesNotMatch(update, /\bCOMMIT\b|\bSAVEPOINT\b/);
        const dry = await button.handler({ idBtnAcao: 1037, campos: { CONFIG: config } });
        assert.equal(JSON.parse(dry.content[0].text).dryRun, true);
        assert.equal(calls.length, 0);
        // CONFIG de Script/Procedure sem o atributo de entidade grava mas não executa ("Erro interno.")
        assert.throws(() => buildButtonUpdate(1, { CONFIG: '<actionConfig><runScript><![CDATA[x]]></runScript></actionConfig>' }), /exige o atributo entityName/);
        assert.throws(() => buildButtonUpdate(1, { CONFIG: '<actionConfig><dbCall name="P"/></actionConfig>' }), /exige o atributo rootEntity/);
        assert.throws(() => buildButtonUpdate(1, { CONFIG: '<actionConfig><dbCall name="P" rootEntity="A"/></actionConfig>', NOMEINSTANCIA: 'B' }), /difere da instância/);
        assert.ok(buildButtonUpdate(1, { CONFIG: '<actionConfig><dbCall name="P" rootEntity="A"/></actionConfig>' }));
        assert.ok(buildButtonUpdate(1, { CONFIG: '<actionConfig><javaCall codModulo="1" className="a.B" entityName="A"/></actionConfig>' }));
        for (const args of [
            { idBtnAcao: '1 OR 1=1', campos: { DESCRICAO: 'x' } },
            { idBtnAcao: 1, campos: {} },
            { idBtnAcao: 1, campos: { 'CONFIG = NULL WHERE 1=1 --': 'x' } },
            { idBtnAcao: 1, campos: { IDBTNACAO: 2 } },
            { idBtnAcao: 1, campos: { ORDEM: '0; DELETE FROM TSIBTA' } },
            { idBtnAcao: 1, campos: { CONFIG: Buffer.from(config).toString('base64') } },
            { idBtnAcao: 1, campos: { DESCRICAO: { $: 'x' } } },
            { idBtnAcao: 1, campos: { TIPO: 'INVALID' } }
        ]) {
            assert.equal((await button.handler({ ...args, confirm: true })).isError, true);
            assert.equal(calls.length, 0);
        }
        setCachedSession({ jsessionid: 'test-session', obtainedAt: Date.now() });
        for (const data of [
            { status: '0', statusMessage: 'ORA-20001: Botao inexistente' },
            { status: '3', statusMessage: 'Sessão expirada' },
            { status: '0', statusMessage: 'Sem permissao DMEXE' }
        ]) {
            calls = [];
            axios.post = async (...args) => { if (String(args[0]).includes('DbExplorerSP.executeQuery')) return { data: { status: '1', responseBody: { rows: [['Produto']] } } }; calls.push(args); return { data }; };
            const result = await button.handler({ idBtnAcao: 1037, campos: { DESCRICAO: "ação d'água" }, confirm: true });
            assert.equal(result.isError, true);
            assert.match(result.content[0].text, /Confira o estado no ERP antes de repetir/);
            assert.equal(calls.length, 1);
            assert.equal(calls[0][1].requestBody.dataSet.rootEntity, 'DMEXE');
        }
        calls = [];
        axios.post = async (...args) => { if (String(args[0]).includes('DbExplorerSP.executeQuery')) return { data: { status: '1', responseBody: { rows: [['Produto']] } } }; calls.push(args); throw Object.assign(new Error('Timeout'), { code: 'ECONNABORTED' }); };
        assert.equal((await button.handler({ idBtnAcao: 1037, campos: { DESCRICAO: 'x' }, confirm: true })).isError, true);
        assert.equal(calls.length, 1);
        assert.equal(safeDmexeError('AB'.repeat(4000)), '[conteúdo binário omitido]');
        assert.ok(!readFileSync(process.env.SANKHYA_LOG_PATH, 'utf8').includes(bytes.toString('hex')));
    } finally { axios.post = original; }
    console.log('OK: binary/CLOB reconstruction, UTF-8, PKs, field validation, dry-run, errors and no retry. No ERP requests.');
} finally { rmSync(dir, { recursive: true, force: true }); }
