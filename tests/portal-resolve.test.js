// Testa a resolução de credencial via portal (core/portal-resolve.js).
// Sobe um "portal" HTTP falso que implementa /internal/resolve e verifica
// o mapeamento para o shape de agentAccess, o gating e o caminho de erro.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';

const {
    portalConfigured,
    resolveViaPortalClient,
    PortalError,
} = await import('../core/portal-resolve.js');
const { identityOf } = await import('../transports/auth.js');

function fakeReq(headers) {
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    return { header: (name) => lower[String(name).toLowerCase()] };
}

// identidade: só token do portal; Bearer primeiro, header antigo na transição
{
    const agent = identityOf(fakeReq({ Authorization: 'Bearer smcp_a_b' }));
    assert.equal(agent.kind, 'agent');
    assert.equal(agent.token, 'smcp_a_b');
    assert.match(agent.hash, /^[a-f0-9]{64}$/);
    assert.equal(identityOf(fakeReq({ Authorization: 'Bearer smcpoauth_x' })).kind, 'oauth');
    const viaHeader = identityOf(fakeReq({ Authorization: 'Bearer token-fixo-antigo', 'X-Sankhya-Agent-Token': 'smcp_c_d' }));
    assert.equal(viaHeader.token, 'smcp_c_d', 'config antiga: token do portal no header');
    assert.equal(identityOf(fakeReq({ Authorization: 'Bearer smcp_a_b', 'X-Sankhya-Agent-Token': 'smcp_a_b' })).token, 'smcp_a_b', 'mesmo token nos dois: ok');
    assert.ok(identityOf(fakeReq({ Authorization: 'Bearer smcp_a_b', 'X-Sankhya-Agent-Token': 'smcp_c_d' })).error, 'divergentes: recusa');
    assert.ok(identityOf(fakeReq({})).error, 'sem token');
    assert.ok(identityOf(fakeReq({ Authorization: 'Bearer token-fixo-antigo' })).error, 'token fixo do servidor descontinuado');
    assert.ok(identityOf(fakeReq({ Authorization: 'smcp_a_b' })).error, 'sem o prefixo Bearer');
}

let received = null;
let erpUserNoCadastro = 'mcp'; // simula o admin editando o usuário no /clientes
const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
        received = { key: req.headers['x-internal-key'], body: JSON.parse(body || '{}') };
        if (received.key !== 'chave-interna-de-teste-123456') {
            res.writeHead(401, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ message: 'X-Internal-Key inválida' }));
        }
        if (received.body.clientId === 'sem-concessao') {
            res.writeHead(403, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ message: 'sem concessão para este cliente' }));
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
            clientId: received.body.clientId,
            name: 'Perfumista',
            environment: 'producao',
            baseUrl: 'https://erp.cliente.com.br/mge/',
            apiType: received.body.clientId === 'cli-gw' ? 'legacy_token'
                : received.body.clientId === 'cli-gwpuro' ? 'gateway' : 'legacy',
            ...(received.body.clientId === 'cli-legacy' ? { databaseType: 'oracle' } : {}),
            access: 'read',
            ...(received.body.clientId === 'cli-legacy' ? { blockedTables: ['TSIUSU', 'TFP*'] } : {}),
            // relay + ativador só no cliente legacy, para checar mapeamento e ausência
            ...(received.body.clientId === 'cli-legacy'
                ? { relayActionId: '1042', writeStrategy: 'relay',
                    activator: { actionId: '1109', moduleId: '264', masterEntity: 'DMEXE',
                        cluster: true, enabled: false, attempts: 2, expectedNodes: ['10.0.0.1', '10.0.0.2'],
                        clusterInvalidation: 'internal' } }
                : {}),
            // modo gateway: só as 3 chaves (sem usuário e senha do ERP)
            secrets: received.body.clientId === 'cli-gwpuro'
                ? { gwClientId: 'gcid', gwClientSecret: 'gcsec', gwToken: 'gxtok' }
                : {
                    erpUser: erpUserNoCadastro,
                    erpPassword: 's3nha',
                    ...(received.body.clientId === 'cli-gw'
                        ? { gwClientId: 'cid', gwClientSecret: 'csec', gwToken: 'xtok' }
                        : {}),
                },
        }));
    });
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = server.address().port;

process.env.PORTAL_URL = `http://127.0.0.1:${port}`;
process.env.PORTAL_INTERNAL_KEY = 'chave-interna-de-teste-123456';

try {
    // gating
    assert.equal(portalConfigured(), true, 'portalConfigured com env setado');

    // legacy client mapping
    const legacy = await resolveViaPortalClient('smcp_tok_1', 'cli-legacy');
    assert.equal(received.body.clientId, 'cli-legacy');
    assert.equal(legacy.env.SANKHYA_BASE_URL, 'https://erp.cliente.com.br', 'strip /mge e barra');
    assert.equal(legacy.env.SANKHYA_MGE_USER, 'mcp');
    assert.equal(legacy.env.SANKHYA_MGE_PASS, 's3nha');
    assert.equal(legacy.env.SANKHYA_ALLOW_WRITE, 'false', 'access read -> write false');
    assert.equal(legacy.env.SANKHYA_GATEWAY_CLIENT_ID, '', 'legacy zera gateway');
    assert.equal(legacy.env.SANKHYA_GATEWAY_X_TOKEN, '');
    assert.equal(legacy.env.SANKHYA_PROFILE, 'cli-legacy');
    assert.ok(legacy.key.startsWith('portal:cli-legacy:read:legacy'));
    assert.deepEqual(legacy.blockedTables, ['TSIUSU', 'TFP*'], 'tabelas protegidas repassadas');

    // admin corrige o usuário do ERP no portal: mesma chave de pool, mas a
    // impressão da conexão muda (o gateway troca o filho) e a sessão em disco
    // é outra (não reaproveita o JSESSIONID do usuário anterior).
    {
        const { upstreamFingerprint } = await import('../core/upstream-fingerprint.js');
        erpUserNoCadastro = 'SUP';
        const editado = await resolveViaPortalClient('smcp_tok_1', 'cli-legacy');
        erpUserNoCadastro = 'mcp';
        assert.equal(editado.env.SANKHYA_MGE_USER, 'SUP');
        assert.equal(editado.key, legacy.key, 'a chave do pool não muda com a edição');
        assert.notEqual(upstreamFingerprint(editado.env), upstreamFingerprint(legacy.env), 'usuário editado troca o filho');
        assert.notEqual(editado.env.SANKHYA_COOKIES_PATH, legacy.env.SANKHYA_COOKIES_PATH, 'usuário editado = sessão nova');
        assert.equal(path.dirname(editado.env.SANKHYA_COOKIES_PATH), path.dirname(legacy.env.SANKHYA_COOKIES_PATH));
        assert.match(path.basename(legacy.env.SANKHYA_COOKIES_PATH), /^cookies-[a-f0-9]{16}\.json$/);
        assert.ok(!legacy.env.SANKHYA_COOKIES_PATH.includes('s3nha'), 'senha não aparece no caminho');
    }
    // banco do cadastro -> dialeto das escritas DMEXE (e chave do pool)
    assert.equal(legacy.env.SANKHYA_DB_TYPE, 'oracle');
    assert.equal(legacy.profile.databaseType, 'oracle');
    assert.ok(legacy.key.endsWith(':oracle'));
    assert.equal(legacy.profile.apiType, 'legacy');
    // relay do cadastro do cliente -> env do MCP
    assert.equal(legacy.env.SANKHYA_RELAY_ACTION_ID, '1042');
    assert.equal(legacy.env.SANKHYA_WRITE_STRATEGY, 'relay');
    // ativador (cache) do cadastro -> documento inline de um perfil só
    const inline = JSON.parse(legacy.env.SANKHYA_MODULE_ACTIVATION_INLINE);
    const prof = inline.profiles['cli-legacy'];
    assert.equal(prof.actionId, 1109);
    assert.equal(prof.activatorModuleId, 264);
    assert.equal(prof.masterEntity, 'DMEXE');
    assert.equal(prof.cluster, true);
    assert.equal(prof.enabled, false);
    assert.equal(prof.baseUrl, 'https://erp.cliente.com.br'); // strip /mge, bate com o ambiente
    assert.deepEqual(prof.expectedNodes, ['10.0.0.1', '10.0.0.2']);
    // a estratégia do cadastro chega ao MCP (antes era descartada e o upload usava sempre ACTIVATE)
    assert.equal(prof.clusterInvalidation, 'internal');

    // legacy_token (a antiga "Opção C"): login legado + token do Gateway anexado
    const gw = await resolveViaPortalClient('smcp_tok_2', 'cli-gw');
    assert.equal(gw.blockedTables, null, 'sem lista = sem restrição');
    assert.equal(gw.env.SANKHYA_GATEWAY_CLIENT_ID, 'cid');
    assert.equal(gw.env.SANKHYA_GATEWAY_CLIENT_SECRET, 'csec');
    assert.equal(gw.env.SANKHYA_GATEWAY_X_TOKEN, 'xtok');
    assert.equal(gw.env.SANKHYA_GATEWAY_ATTACH, 'reactive');
    assert.ok(gw.key.includes(':legacy_token:'));
    // sem banco no cadastro -> vazio (não herda o do processo)
    assert.equal(gw.env.SANKHYA_DB_TYPE, '');
    // sem relay/ativador no cadastro -> env vazia
    assert.equal(gw.env.SANKHYA_RELAY_ACTION_ID, '');
    assert.equal(gw.env.SANKHYA_WRITE_STRATEGY, '');
    assert.equal(gw.env.SANKHYA_MODULE_ACTIVATION_INLINE, '');

    // modo só API Gateway (#141): transporte Bearer, sem login legado nem anexo reativo
    const gp = await resolveViaPortalClient('smcp_tok_4', 'cli-gwpuro');
    assert.equal(gp.env.SANKHYA_TRANSPORT, 'gateway');
    assert.equal(gp.env.SANKHYA_GATEWAY_CLIENT_ID, 'gcid');
    assert.equal(gp.env.SANKHYA_GATEWAY_CLIENT_SECRET, 'gcsec');
    assert.equal(gp.env.SANKHYA_GATEWAY_X_TOKEN, 'gxtok');
    assert.equal(gp.env.SANKHYA_GATEWAY_ATTACH, '');
    assert.equal(gp.env.SANKHYA_MGE_USER, '');
    assert.equal(gp.env.SANKHYA_MGE_PASS, '');
    assert.ok(gp.key.includes(':gateway:'));
    // os outros modos zeram o transporte (não herdam 'gateway' de outro cliente)
    assert.equal(gw.env.SANKHYA_TRANSPORT, '');
    assert.equal(legacy.env.SANKHYA_TRANSPORT, '');

    // erro do portal (403) vira erro bloqueado, sem vazar nada
    await assert.rejects(
        () => resolveViaPortalClient('smcp_tok_3', 'sem-concessao'),
        (e) => e instanceof PortalError && e.status === 403 && /RESULTADO=BLOQUEADO; origem=portal; status=403/.test(e.message),
    );

    // chave interna enviada corretamente (nunca vem do agente)
    assert.equal(received.key, 'chave-interna-de-teste-123456');

    // pausa depois de senha recusada: pessoas diferentes usam pastas de sessão diferentes e a mesma pasta de pausa
    const um = await resolveViaPortalClient('smcp_um_x', 'cli-legacy');
    const dois = await resolveViaPortalClient('smcp_dois_x', 'cli-legacy');
    assert.notEqual(um.env.SANKHYA_COOKIES_PATH, dois.env.SANKHYA_COOKIES_PATH);
    assert.ok(um.env.SANKHYA_LOGIN_PARADA_DIR);
    assert.equal(um.env.SANKHYA_LOGIN_PARADA_DIR, dois.env.SANKHYA_LOGIN_PARADA_DIR);

    console.log('portal-resolve: OK');
} finally {
    server.close();
}
