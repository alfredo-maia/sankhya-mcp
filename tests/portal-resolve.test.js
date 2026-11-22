// Testa a resolução de credencial via portal (core/portal-resolve.js).
// Sobe um "portal" HTTP falso que implementa /internal/resolve e verifica
// o mapeamento para o shape de agentAccess, o gating e o caminho de erro.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

const {
    portalConfigured,
    usePortal,
    agentTokenOf,
    resolveViaPortal,
} = await import('../core/portal-resolve.js');

function fakeReq({ profile, token }) {
    const headers = {};
    if (token) headers['x-sankhya-agent-token'] = token;
    return {
        query: { profile },
        header(name) {
            return headers[String(name).toLowerCase()];
        },
    };
}

let received = null;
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
            apiType: received.body.clientId === 'cli-gw' ? 'gateway' : 'legacy',
            access: 'read',
            // relay + ativador só no cliente legacy, para checar mapeamento e ausência
            ...(received.body.clientId === 'cli-legacy'
                ? { relayActionId: '1042', writeStrategy: 'relay',
                    activator: { actionId: '1109', moduleId: '264', masterEntity: 'DMEXE',
                        cluster: true, enabled: false, attempts: 2, expectedNodes: ['10.0.0.1', '10.0.0.2'] } }
                : {}),
            secrets: {
                erpUser: 'mcp',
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
    assert.equal(usePortal(fakeReq({ profile: 'x' })), false, 'sem token -> não usa portal');
    assert.equal(usePortal(fakeReq({ profile: 'x', token: 'smcp_a_b' })), true, 'com token -> usa portal');
    assert.equal(agentTokenOf(fakeReq({ token: 'smcp_a_b' })), 'smcp_a_b');

    // legacy client mapping
    const legacy = await resolveViaPortal(fakeReq({ profile: 'cli-legacy', token: 'smcp_tok_1' }));
    assert.equal(received.body.clientId, 'cli-legacy');
    assert.equal(legacy.env.SANKHYA_BASE_URL, 'https://erp.cliente.com.br', 'strip /mge e barra');
    assert.equal(legacy.env.SANKHYA_MGE_USER, 'mcp');
    assert.equal(legacy.env.SANKHYA_MGE_PASS, 's3nha');
    assert.equal(legacy.env.SANKHYA_ALLOW_WRITE, 'false', 'access read -> write false');
    assert.equal(legacy.env.SANKHYA_GATEWAY_CLIENT_ID, '', 'legacy zera gateway');
    assert.equal(legacy.env.SANKHYA_GATEWAY_X_TOKEN, '');
    assert.equal(legacy.env.SANKHYA_PROFILE, 'cli-legacy');
    assert.ok(legacy.key.startsWith('portal:cli-legacy:read:legacy'));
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

    // gateway client mapping
    const gw = await resolveViaPortal(fakeReq({ profile: 'cli-gw', token: 'smcp_tok_2' }));
    assert.equal(gw.env.SANKHYA_GATEWAY_CLIENT_ID, 'cid');
    assert.equal(gw.env.SANKHYA_GATEWAY_CLIENT_SECRET, 'csec');
    assert.equal(gw.env.SANKHYA_GATEWAY_X_TOKEN, 'xtok');
    assert.equal(gw.env.SANKHYA_GATEWAY_ATTACH, 'reactive');
    assert.ok(gw.key.endsWith(':gw'));
    // sem relay/ativador no cadastro -> env vazia
    assert.equal(gw.env.SANKHYA_RELAY_ACTION_ID, '');
    assert.equal(gw.env.SANKHYA_WRITE_STRATEGY, '');
    assert.equal(gw.env.SANKHYA_MODULE_ACTIVATION_INLINE, '');

    // erro do portal (403) vira erro bloqueado, sem vazar nada
    await assert.rejects(
        () => resolveViaPortal(fakeReq({ profile: 'sem-concessao', token: 'smcp_tok_3' })),
        /RESULTADO=BLOQUEADO; origem=portal; status=403/,
    );

    // chave interna enviada corretamente (nunca vem do agente)
    assert.equal(received.key, 'chave-interna-de-teste-123456');

    console.log('portal-resolve: OK');
} finally {
    server.close();
}
