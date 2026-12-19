import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'activation-profiles-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'perfil-a', SANKHYA_MGE_PASS: 'test-only',
    SANKHYA_ALLOW_WRITE: 'true', SANKHYA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_MODULE_ACTIVATION_CONFIG: path.join(dir, 'activation.json') });
const configs = { profiles: {
    'perfil-a': { enabled: true, baseUrl: 'http://127.0.0.1:9', actionId: 11, activatorModuleId: 99,
        masterEntity: 'DMEXE', cluster: true, expectedNodes: ['A', 'B'] },
    'perfil-b': { enabled: true, baseUrl: 'http://127.0.0.1:9', actionId: 22, activatorModuleId: 199,
        masterEntity: 'ModuloAdicional', resourceId: 'br.exemplo.Tela', cluster: false, expectedNodes: ['C'] }
}, stateDir: path.join(dir, 'states') };
writeFileSync(process.env.SANKHYA_MODULE_ACTIVATION_CONFIG, JSON.stringify(configs));
const { default: axios } = await import('axios');
const original = axios.post;
try {
    const { activationConfig, registrationConfig, invokeActivator, deploymentState, listDeployments } = await import('../core/module-activation.js');
    const { resetEventRuntime } = await import('../core/event-write.js');
    const { setCachedSession } = await import('../core/session.js');
    const { default: tools } = await import('../tools/module-activation.js');
    const status = tools.find(tool => tool.definition.name === 'mge_modulo_status_ativador').handler;
    const register = tools.find(tool => tool.definition.name === 'mge_modulo_registrar_ativador').handler;
    const dry = JSON.parse((await register({ confirm: false })).content[0].text);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.wouldSend.semReenviarJar, true);
    let calls = 0, registrationReply = { protocol: 1, operation: 'REGISTER', registered: true,
        node: 'A', nodes: ['A', 'B'], cluster: true, capabilities: ['RESET_EVENTS'] };
    axios.post = async (url, payload) => {
        calls++;
        if (String(url).includes('TelasAdicionais.restartEntity')) return { data: '<serviceResponse status="1"/>' };
        assert.ok(String(url).includes('ActionButtonsSP.executeJava'));
        const current = configs.profiles[process.env.SANKHYA_PROFILE];
        const call = payload.requestBody.javaCall;
        assert.equal(call.actionID, String(current.actionId));
        assert.equal(call.masterEntityName, current.masterEntity);
        // cadastro sem resourceId → resourceID da tela adicional da instância (TDDPER: <resourceID>.<IDBTNACAO>)
        assert.equal(new URL(url).searchParams.get('resourceID'), current.resourceId || `br.com.sankhya.menu.adicional.${current.masterEntity}`);
        const params = Object.fromEntries(call.params.param.map(p => [p.paramName, p.$]));
        if (params.OPERACAO === 'REGISTER') {
            assert.equal(params.EXPECTED_NODES, '');
            return { data: { status: '2', statusMessage: 'DM_MCP_ACTIVATION_V1:' + JSON.stringify(registrationReply) } };
        }
        assert.equal(params.OPERACAO, 'RESET_EVENTS');
        assert.equal(params.EXPECTED_NODES, current.expectedNodes.join(','));
        const out = { protocol: 1, operation: 'RESET_EVENTS', node: current.expectedNodes[0], cluster: current.cluster,
            completed: true, expectedNodes: current.expectedNodes,
            acknowledgements: Object.fromEntries(current.expectedNodes.map(node => [node, { node, verified: true, entities: ['ItemNota'] }])) };
        return { data: { status: '2', statusMessage: 'DM_MCP_ACTIVATION_V1:' + JSON.stringify(out) } };
    };
    setCachedSession({ jsessionid: 'test-only', obtainedAt: Date.now() });
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    for (let i = 0; i < ids.length; i++) {
        const profile = i === 0 ? 'perfil-a' : 'perfil-b';
        const folder = path.join(configs.stateDir, ids[i]);
        mkdirSync(folder, { recursive: true });
        writeFileSync(path.join(folder, 'state.json'), JSON.stringify({ id: ids[i], target: 'AGENT_ENV', profile,
            baseUrl: 'http://127.0.0.1:9', codModulo: 42, phase: 'prepared' }));
    }
    for (const [profile, own, other] of [['perfil-a', ids[0], ids[1]], ['perfil-b', ids[1], ids[0]]]) {
        process.env.SANKHYA_PROFILE = profile;
        const before = calls;
        const local = JSON.parse((await status()).content[0].text);
        assert.equal(local.perfil, profile);
        assert.equal(local.actionId, configs.profiles[profile].actionId);
        const config = await activationConfig();
        assert.equal((await deploymentState(config, own)).profile, profile);
        await assert.rejects(deploymentState(config, other), /outro cliente\/perfil\/ambiente/);
        assert.deepEqual((await listDeployments(config)).map(record => record.deploymentId), [own]);
        assert.equal(calls, before, 'status/listagem não chamam ERP');
        assert.equal((await resetEventRuntime(['ItemNota'])).cacheEventos.confirmado, true);
    }
    process.env.SANKHYA_PROFILE = 'perfil-a';
    configs.profiles['perfil-a'].enabled = false;
    configs.profiles['perfil-a'].expectedNodes = [];
    writeFileSync(process.env.SANKHYA_MODULE_ACTIVATION_CONFIG, JSON.stringify(configs));
    assert.equal(await activationConfig(), null);
    const registered = await register({ confirm: true });
    assert.ok(!registered.isError, JSON.stringify(registered));
    assert.deepEqual(JSON.parse(registered.content[0].text).nodes, ['A', 'B']);
    assert.equal(await activationConfig(), null, 'REGISTER não habilita configuração automaticamente');
    const beforeUnsafe = calls;
    await assert.rejects(invokeActivator(await registrationConfig(), 'RESET_EVENTS', { entities: ['ItemNota'] }), /somente REGISTER/);
    assert.equal(calls, beforeUnsafe, 'cadastro de descoberta não pode limpar cache nem gravar JAR');
    const goodReply = registrationReply;
    for (const change of [{ registered: false }, { nodes: ['A'] }, { nodes: ['A', 'A'] }, { node: 'X' }, { cluster: false, nodes: ['A'] }]) {
        registrationReply = { ...goodReply, ...change };
        assert.equal((await register({ confirm: true })).isError, true, 'topologia inválida não é aceita');
    }
    registrationReply = goodReply;
    process.env.SANKHYA_PROFILE = 'perfil-sem-cadastro';
    const before = calls;
    const missing = JSON.parse((await status()).content[0].text);
    assert.equal(missing.configurado, false);
    assert.equal(missing.perfil, 'perfil-sem-cadastro');
    assert.equal(calls, before);
} finally {
    axios.post = original;
    rmSync(dir, { recursive: true, force: true });
}
console.log('OK: status local, RESET_EVENTS e estados isolados por perfil, mesmo com target/URL iguais; ERP simulado.');
