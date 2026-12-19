// Banco explícito do ERP simulado; nenhum banco real é acessado.
process.env.SANKHYA_DB_TYPE = process.env.TEST_ACTIVATION_DB || 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const dir = mkdtempSync(path.join(tmpdir(), 'managed-activation-'));
const target = process.env.TEST_ACTIVATION_TARGET || 'SOCIAL';
const clustered = target === 'SOCIAL';
const nodes = clustered ? ['A', 'B'] : ['A'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: target,
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_MOTA_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true',
    SANKHYA_BASE_URL: 'http://127.0.0.1:9', SANKHYA_MOTA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_MODULE_ACTIVATION_CONFIG: path.join(dir, 'activation.json') });
const config = { stateDir: path.join(dir, 'states'), clients: { [target]: { enabled: true, baseUrl: 'http://127.0.0.1:9',
    actionId: 11, activatorModuleId: 99, masterEntity: 'ModuloAdicional', cluster: clustered, expectedNodes: nodes, activationAttempts: 2 } } };
writeFileSync(process.env.SANKHYA_MODULE_ACTIVATION_CONFIG, JSON.stringify(config));
function fixture(version) {
    const file = path.join(dir, `v${version}.jar`);
    // Cabeçalho de classe Java 8 (CAFEBABE, major 52): o upload recusa .class ilegível ou > 52.
    execFileSync('python3', ['-c', "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'w'); z.writestr('br/test/Action.class',b'\\xca\\xfe\\xba\\xbe\\x00\\x00\\x00\\x34'+('fixture-'+sys.argv[2]).encode()); z.close()", file, String(version)]);
    return readFileSync(file);
}
try {
    const previous = fixture(1), next = fixture(2), other = fixture(3);
    const { default: axios } = await import('axios');
    const original = axios.post;
    const { setCachedSession } = await import('../core/session.js');
    const { activationConfig, parseActivatorResponse, validateActivatorJarKey } = await import('../core/module-activation.js');
    const { default: uploads } = await import('../tools/modulo-java.js');
    const { default: tools } = await import('../tools/module-activation.js');
    const tool = name => tools.find(t => t.definition.name === name).handler;
    const data = r => JSON.parse(r.content[0].text);
    const upload = uploads[0].handler;
    const args = { codModulo: 42, codJar: 1, nomeArquivo: 'new.jar', conteudoBase64: next.toString('base64'), sha256Esperado: sha(next), classesEsperadas: ['br.test.Action'], confirm: true };
    let current, calls, mode, inspectFail, backupFail, restartFail, attempts;
    const reset = () => { current = previous; calls = []; mode = 'ok'; inspectFail = false; backupFail = false; restartFail = false; attempts = 0; setCachedSession({ jsessionid: 'test-only', obtainedAt: Date.now() }); };
    const envelope = out => ({ data: { status: '2', statusMessage: Buffer.from('DM_MCP_ACTIVATION_V1:' + JSON.stringify(out)).toString('base64') } });
    const writes = () => calls.filter(c => c.operation === 'WRITE');
    axios.post = async (url, payload) => {
        if (String(url).includes('ActionButtonsSP.executeJava')) {
            const java = payload.requestBody.javaCall;
            assert.equal(java.actionID, '11');
            // sem resourceId no cadastro, vai o da tela adicional da instância: é com ele que o
            // ButtonAuthorization confere a liberação do botão na TDDPER (sem ele, só o SUP passa)
            assert.match(String(url), /[?&]resourceID=br\.com\.sankhya\.menu\.adicional\.ModuloAdicional(&|$)/);
            const params = Object.fromEntries(java.params.param.map(p => [p.paramName, p.$]));
            calls.push({ operation: params.OPERACAO });
            const out = { protocol: 1, operation: params.OPERACAO, node: 'A', cluster: clustered,
                // Retorno real do JSONObject(Map) com BigDecimal: IDs como strings.
                codModulo: mode === 'numeric-keys' ? Number(params.CODMODULO) : params.CODMODULO,
                codJar: mode === 'numeric-keys' ? Number(params.CODJAR) : params.CODJAR,
                databaseLockDialects: mode === 'legacy-activator' ? undefined : ['oracle', 'sqlserver'] };
            if (mode === 'wrong-module') out.codModulo = '247';
            if (mode === 'wrong-jar') out.codJar = '2';
            if (mode === 'invalid-key') out.codJar = true;
            if (params.OPERACAO === 'REGISTER') return envelope({ ...out, registered: true, nodes });
            if (params.OPERACAO === 'INSPECT' && inspectFail) return { data: { status: '0' } };
            if (params.OPERACAO === 'BACKUP' || params.OPERACAO === 'INSPECT') return envelope({ ...out, exists: current !== null,
                ...(current ? { bytes: current.length, sha256: backupFail ? '0'.repeat(64) : sha(current), fileName: 'previous.jar',
                    ...(params.OPERACAO === 'BACKUP' ? { contentBase64: current.toString('base64') } : {}) } : {}) });
            assert.equal(params.OPERACAO, 'ACTIVATE'); attempts++;
            const acknowledgements = Object.fromEntries(nodes.map(node => [node, { node, verified: true, sha256: sha(current), classes: ['br.test.Action'] }]));
            let pendingNodes = [];
            if (mode === 'missing' || mode === 'transient' && attempts === 1) {
                const missing = nodes[nodes.length - 1]; delete acknowledgements[missing]; pendingNodes = [missing];
            }
            if (mode === 'negative-ack') { acknowledgements.A.verified = false; acknowledgements.A.error = 'SHA divergente no nó'; pendingNodes = ['A']; }
            if (mode === 'wrong-hash') acknowledgements.A.sha256 = '0'.repeat(64);
            if (mode === 'wrong-class') acknowledgements.A.classes = [];
            return envelope({ ...out, sha256: sha(current), expectedNodes: nodes, acknowledgements, pendingNodes, errors: [],
                schedulerUpdated: pendingNodes.length === 0, completed: pendingNodes.length === 0 });
        }
        if (String(url).includes('CRUDServiceProvider.saveRecord')) {
            calls.push({ operation: 'WRITE' });
            const plsql = payload.requestBody.dataSet.dataRow.localFields.PLSQL.$;
            const chunks = process.env.SANKHYA_DB_TYPE === 'sqlserver'
                ? [...plsql.matchAll(/SET @v_arquivo = @v_arquivo \+ 0x([a-f0-9]+);/g)]
                : [...plsql.matchAll(/WRITEAPPEND\(v_arquivo, \d+, HEXTORAW\('([a-f0-9]+)'\)\)/g)];
            current = Buffer.concat(chunks.map(m => Buffer.from(m[1], 'hex')));
            if (mode === 'write-timeout') throw Object.assign(new Error('Timeout após commit simulado'), { code: 'ECONNABORTED' });
            return { data: { status: '1' } };
        }
        if (String(url).includes('DbExplorerSP.executeQuery')) { calls.push({ operation: 'LINKS' }); return { data: { status: '1', responseBody: { rows: [['Produto']] } } }; }
        assert.ok(String(url).includes('TelasAdicionais.restartEntity'));
        calls.push({ operation: 'RESTART' });
        return { data: `<serviceResponse status="${restartFail ? 0 : 1}"/>` };
    };
    try {
        for (const [module, jar] of [[265,1], ['265','1'], [265,'1'], ['265',1]]) {
            const checked = validateActivatorJarKey({codModulo:module,codJar:jar,sha256:'keep'}, {codModulo:265,codJar:1});
            assert.equal(checked.codModulo,265); assert.equal(checked.codJar,1); assert.equal(checked.sha256,'keep');
        }
        for (const bad of [undefined,null,true,false,{},[],0,-1,1.5,NaN,Infinity,9007199254740992,
            '', ' ', ' 265', '265 ', '265x', '2.65e2', '265.0', '+265', '0265', '9007199254740992']) {
            for (const key of ['codModulo','codJar']) assert.throws(() => validateActivatorJarKey({codModulo:265,codJar:1,[key]:bad}, {codModulo:265,codJar:1}), /inválida/);
        }
        assert.throws(() => validateActivatorJarKey({codModulo:'247',codJar:'1'}, {codModulo:265,codJar:1}), /outra chave.*Esperada: módulo 265.*recebida: módulo 247/);
        assert.throws(() => validateActivatorJarKey({codModulo:'265',codJar:'2'}, {codModulo:265,codJar:1}), /outra chave/);
        assert.throws(() => validateActivatorJarKey({codModulo:'265',codJar:'1'}, {codModulo:'265',codJar:1}), /solicitada inválida/);
        reset(); mode='numeric-keys';
        const numeric = await upload(args);
        assert.ok(!numeric.isError, JSON.stringify(numeric)); assert.equal(writes().length,1);
        reset();
        assert.ok(!parseActivatorResponse({ status: '2', statusMessage: 'DM_MCP_ACTIVATION_V1:{"protocol":1,"operation":"REGISTER"}' }, 'REGISTER').completed);
        const latin = Buffer.from('DM_MCP_ACTIVATION_V1:' + JSON.stringify({ protocol: 1, operation: 'BACKUP', fileName: 'ação.jar' }), 'latin1').toString('base64');
        assert.equal(parseActivatorResponse({ status: '2', statusMessage: latin }, 'BACKUP').fileName, 'ação.jar');
        assert.throws(() => parseActivatorResponse({ status: '0', statusMessage: 'DM_MCP_ACTIVATION_V1:{}' }, 'REGISTER'));
        const dry = await upload({ ...args, confirm: false });
        assert.equal(data(dry).dryRun, true); assert.equal(calls.length, 0);
        const invalid = Buffer.from('not a ZIP');
        assert.equal((await upload({ ...args, conteudoBase64: invalid.toString('base64'), sha256Esperado: sha(invalid) })).isError, true);
        assert.equal(calls.length, 0, 'ZIP inválido não chama ERP');
        assert.equal((await upload({ ...args, classesEsperadas: ['missing.Action'] })).isError, true);
        assert.equal(calls.length, 0, 'classe ausente no candidato não chama ERP');
        assert.equal((await upload({ ...args, classesEsperadas: [] })).isError, true);
        assert.equal((await upload({ ...args, codModulo: 99 })).isError, true);
        if (process.env.SANKHYA_DB_TYPE === 'sqlserver') {
            reset(); mode = 'legacy-activator';
            const blocked = await upload(args);
            assert.equal(blocked.isError, true); assert.equal(writes().length, 0, 'ativador Oracle antigo bloqueia antes de gravar no SQL Server');
            reset();
        }
        for (const badKey of ['wrong-module', 'wrong-jar', 'invalid-key']) {
            reset(); mode = badKey;
            assert.equal((await upload(args)).isError, true);
            assert.equal(writes().length, 0, 'chave divergente ou inválida deve parar no BACKUP antes de escrever');
        }
        reset();
        const success = await upload(args);
        assert.ok(!success.isError, JSON.stringify(success));
        const completed = data(success), id = completed.deploymentId;
        assert.equal(completed.phase, 'complete'); assert.equal(completed.ativacaoRuntimeConfirmada, true);
        assert.deepEqual(current, next); assert.equal(writes().length, 1);
        const folder = path.join(config.stateDir, id);
        assert.deepEqual(readFileSync(path.join(folder, 'previous.jar')), previous);
        assert.equal(statSync(path.join(folder, 'previous.jar')).mode & 0o777, 0o600);
        assert.equal(statSync(folder).mode & 0o777, 0o700);
        assert.ok(!readFileSync(path.join(folder, 'state.json'), 'utf8').includes(previous.toString('base64')));
        const beforeStatus = calls.length;
        await tool('mge_modulo_status_deploy')({ deploymentId: id }); assert.equal(calls.length, beforeStatus);
        const listed = data(await tool('mge_modulo_listar_deploys')({ codModulo: 42 }));
        assert.ok(listed.deployments.some(d => d.deploymentId === id && d.sha256 === sha(next)));
        assert.equal(calls.length, beforeStatus, 'recuperar ID perdido não acessa o ERP');
        const rollback = await tool('mge_modulo_reverter_jar')({ deploymentId: id, classesEsperadas: ['br.test.Action'], confirm: true });
        assert.ok(!rollback.isError, JSON.stringify(rollback)); assert.deepEqual(current, previous); assert.equal(writes().length, 2);
        if (process.env.SANKHYA_DB_TYPE === 'sqlserver') {
            mode = 'legacy-activator';
            assert.equal((await tool('mge_modulo_reverter_jar')({ deploymentId: id, classesEsperadas: ['br.test.Action'], confirm: true })).isError, true);
            assert.equal(writes().length, 2); mode = 'ok';
        }
        current = other;
        assert.equal((await tool('mge_modulo_reverter_jar')({ deploymentId: id, classesEsperadas: ['br.test.Action'], confirm: true })).isError, true);
        assert.equal(writes().length, 2, 'rollback não sobrescreve outra versão');

        reset(); mode = 'write-timeout';
        const unknown = data(await upload(args));
        assert.equal(unknown.phase, 'write_unknown'); assert.equal(unknown.gravadoNoBanco, null);
        mode = 'ok';
        assert.ok(!(await tool('mge_modulo_ativar_jar')({ deploymentId: unknown.deploymentId, confirm: true })).isError);
        assert.equal(writes().length, 1, 'retomada após timeout não reenvia JAR já persistido');
        reset(); mode = 'missing';
        const missing = data(await upload(args));
        assert.equal(missing.phase, 'activation_pending'); assert.equal(missing.gravadoNoBanco, true);
        assert.equal(missing.ativacaoRuntimeConfirmada, false); assert.equal(attempts, 2); assert.equal(writes().length, 1);
        mode = 'ok';
        assert.ok(!(await tool('mge_modulo_ativar_jar')({ deploymentId: missing.deploymentId, confirm: true })).isError);
        assert.equal(writes().length, 1);
        reset(); mode = 'negative-ack';
        assert.equal((await upload(args)).isError, true); assert.equal(attempts, 1, 'erro explícito de nó não deve ser repetido automaticamente');
        reset(); mode = 'transient';
        assert.ok(!(await upload(args)).isError); assert.equal(attempts, 2); assert.equal(writes().length, 1);
        for (const wrong of ['wrong-hash', 'wrong-class']) {
            reset(); mode = wrong;
            const bad = await upload(args); assert.equal(bad.isError, true); assert.equal(data(bad).ativacaoRuntimeConfirmada, false);
            assert.equal(writes().length, 1);
        }
        reset(); inspectFail = true;
        const partial = data(await upload(args));
        assert.equal(partial.gravadoNoBanco, true); assert.equal(partial.checksumBlobConfirmado, false);
        reset(); backupFail = true;
        assert.equal((await upload(args)).isError, true); assert.equal(writes().length, 0);
        reset(); restartFail = true;
        const entitiesPending = data(await upload(args));
        assert.equal(entitiesPending.phase, 'entities_pending'); assert.equal(entitiesPending.ativacaoRuntimeConfirmada, true);
        reset(); current = null; mode = 'wrong-module';
        assert.equal((await upload(args)).isError, true); assert.equal(writes().length, 0, 'módulo vazio não dispensa validação da chave');
        reset(); current = null;
        const fresh = data(await upload(args));
        assert.equal(fresh.codModulo, 42); assert.equal(fresh.codJar, 1);
        assert.equal(fresh.backupDisponivel, false);
        assert.equal((await tool('mge_modulo_reverter_jar')({ deploymentId: fresh.deploymentId, classesEsperadas: ['br.test.Action'], confirm: true })).isError, true);
        assert.equal(writes().length, 1);
        const originalUrl = config.clients[target].baseUrl;
        config.clients[target].baseUrl = 'http://wrong-env'; writeFileSync(process.env.SANKHYA_MODULE_ACTIVATION_CONFIG, JSON.stringify(config));
        await assert.rejects(activationConfig(), /URL/);
        config.clients[target].baseUrl = originalUrl;
        const audit = readFileSync(process.env.SANKHYA_LOG_PATH, 'utf8');
        assert.ok(!audit.includes(previous.toString('base64')));
        assert.ok(!audit.includes(next.toString('base64')));
        assert.ok(readdirSync(config.stateDir).length > 0);
        console.log(`OK ${target}: backup, ZIP/CRC, SHA, ${clustered ? 'cluster ACKs' : 'single node'}, bounded activation retry, timeout recovery, rollback and log redaction. No ERP requests.`);
    } finally { axios.post = original; }
} finally { rmSync(dir, { recursive: true, force: true }); }
