// Testa o roteamento multi-cliente por sessão (core/client-router.js):
// seleção por nome exato, recusa de ambiguidade/substring, bloqueio de escrita
// sem cliente e com alvo divergente, e re-checagem de concessão (ACL fresca).
// Sobe um "portal" HTTP falso (/internal/my-clients, /resolve, /resolve-oauth).
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

// Estado mutável do portal falso (para simular revogação de concessão).
let clientsState = [
    { clientId: 'social', name: 'Social', environment: 'producao', apiType: 'legacy', access: 'write', isProduction: true },
    { clientId: 'rm', name: 'RM', environment: 'homologacao', apiType: 'legacy', access: 'read', isProduction: false },
    { clientId: 'dup1', name: 'Loja', environment: 'producao', apiType: 'legacy', access: 'write', isProduction: true },
    { clientId: 'dup2', name: 'Loja', environment: 'homologacao', apiType: 'legacy', access: 'read', isProduction: false },
];
let mode = 'multi';
let pinnedClientId = null;

function resolveBody(clientId) {
    const c = clientsState.find((x) => x.clientId === clientId);
    return {
        clientId,
        name: c ? c.name : clientId,
        environment: c ? c.environment : 'producao',
        baseUrl: 'https://erp.cliente.com.br/mge/',
        apiType: c?.apiType || 'legacy',
        access: c ? c.access : 'read',
        tokenReadOnly: !!(c && c.tokenReadOnly),
        secrets: { erpUser: 'mcp', erpPassword: 's3nha' },
    };
}

const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
        const payload = JSON.parse(body || '{}');
        res.setHeader('content-type', 'application/json');
        if (req.url === '/internal/my-clients') {
            return res.end(JSON.stringify({ mode, pinnedClientId, clients: clientsState }));
        }
        if (req.url === '/internal/resolve' || req.url === '/internal/resolve-oauth') {
            const clientId = payload.clientId;
            const c = clientsState.find((x) => x.clientId === clientId);
            if (!c) {
                res.writeHead(403);
                return res.end(JSON.stringify({ message: 'sem concessão para este cliente' }));
            }
            return res.end(JSON.stringify(resolveBody(clientId)));
        }
        res.writeHead(404);
        res.end('{}');
    });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = server.address().port;
process.env.PORTAL_URL = `http://127.0.0.1:${port}`;
process.env.PORTAL_INTERNAL_KEY = 'chave-interna-de-teste-123456';

const { createClientRouter } = await import('../core/client-router.js');
const { myClientsVia, resolveViaOAuthClient } = await import('../core/portal-resolve.js');

// Stub de filho: registra para qual cliente foi criado e devolve um upstream.
function makeEnsureChild() {
    const spawned = [];
    const ensureChild = async (aa) => {
        spawned.push(aa.env.SANKHYA_PROFILE);
        return {
            callTool: async ({ name }) => ({ content: [{ type: 'text', text: `ok:${name}:${aa.env.SANKHYA_PROFILE}` }] }),
            listTools: async () => ({ tools: [] }),
        };
    };
    return { ensureChild, spawned };
}

async function newRouter(identity = { agentToken: 'smcp_a_b' }) {
    const who = await myClientsVia(identity);
    const { ensureChild, spawned } = makeEnsureChild();
    const router = createClientRouter({ identity, who, ensureChild });
    return { router, spawned };
}

try {
    // myClientsVia devolve o shape novo
    const who = await myClientsVia({ agentToken: 'smcp_a_b' });
    assert.equal(who.mode, 'multi');
    assert.equal(who.pinnedClientId, null);
    assert.equal(who.clients.length, 4);

    // init multi (sem pin, >1 cliente) NÃO auto-seleciona
    {
        const { router } = await newRouter();
        await router.init();
        assert.equal(router.activeUpstream(), null, 'multi não auto-seleciona');
        const act = router.requireActive();
        assert.equal(act.ok, false, 'sem cliente -> requireActive bloqueia');
    }

    // seleção por nome exato ativa o cliente e dá o cartão com PRODUÇÃO
    {
        const { router } = await newRouter();
        await router.init();
        const r = await router.selectClient('Social');
        assert.equal(r.ok, true);
        assert.match(r.text, /Social/);
        assert.match(r.text, /PRODUÇÃO/);
        assert.match(r.text, /escrita/);
        assert.equal(router.activeName(), 'Social');
    }

    // substring não resolve
    {
        const { router } = await newRouter();
        const r = await router.selectClient('soc');
        assert.equal(r.ok, false);
        assert.match(r.text, /não encontrado/);
    }

    // nome ambíguo recusa e pede clientId
    {
        const { router } = await newRouter();
        const r = await router.selectClient('Loja');
        assert.equal(r.ok, false);
        assert.match(r.text, /ambíguo/);
        // mas pelo clientId resolve
        const ok = await router.selectClient('dup1');
        assert.equal(ok.ok, true);
        assert.equal(router.activeName(), 'Loja');
    }

    // escrita com alvo divergente do ativo é bloqueada
    {
        const { router } = await newRouter();
        await router.selectClient('Social');
        const chk = await router.assertWriteTarget('RM');
        assert.equal(chk.ok, false);
        assert.match(chk.text, /≠ sessão ativa/);
    }

    // escrita no cliente certo e com concessão de escrita passa
    {
        const { router } = await newRouter();
        await router.selectClient('Social');
        const chk = await router.assertWriteTarget('Social');
        assert.equal(chk.ok, true);
    }

    // escrita em cliente com concessão só de leitura é bloqueada
    {
        const { router } = await newRouter();
        await router.selectClient('RM');
        const chk = await router.assertWriteTarget('RM');
        assert.equal(chk.ok, false);
        assert.match(chk.text, /não permite escrita/);
    }

    // token só de leitura (concessão de escrita) explica o motivo e como resolver
    {
        const saved = clientsState;
        clientsState = clientsState.map((c) =>
            c.clientId === 'social' ? { ...c, access: 'read', tokenReadOnly: true } : c,
        );
        const { router } = await newRouter();
        await router.selectClient('Social');
        const chk = await router.assertWriteTarget('Social');
        assert.equal(chk.ok, false);
        assert.match(chk.text, /token é só de leitura/);
        assert.match(await router.listClientsText(), /token só de leitura/);
        clientsState = saved;
    }

    // escrita sem cliente selecionado é bloqueada
    {
        const { router } = await newRouter();
        const chk = await router.assertWriteTarget('Social');
        assert.equal(chk.ok, false);
        assert.match(chk.text, /sem cliente selecionado/);
    }

    // concessão revogada durante a sessão → bloqueia na próxima escrita (ACL fresca)
    {
        const { router } = await newRouter();
        await router.selectClient('Social');
        const saved = clientsState;
        clientsState = clientsState.filter((c) => c.clientId !== 'social'); // revoga
        const chk = await router.assertWriteTarget('Social');
        assert.equal(chk.ok, false);
        assert.match(chk.text, /não existe mais|não encontrado/);
        clientsState = saved; // restaura
    }

    // init com pin (OAuth fixo) auto-seleciona o cliente do token
    {
        mode = 'single';
        pinnedClientId = 'social';
        const identity = { oauthToken: 'smcpoauth_x' };
        const who2 = await myClientsVia(identity);
        const { ensureChild } = makeEnsureChild();
        const router = createClientRouter({ identity, who: who2, ensureChild });
        await router.init();
        assert.equal(router.activeName(), 'Social', 'pin auto-seleciona');
        mode = 'multi';
        pinnedClientId = null;
    }

    // resolveViaOAuthClient envia o clientId ao portal e mapeia o agentAccess
    {
        const aa = await resolveViaOAuthClient('smcpoauth_x', 'rm');
        assert.equal(aa.env.SANKHYA_PROFILE, 'rm');
        assert.equal(aa.env.SANKHYA_ALLOW_WRITE, 'false', 'rm é read');
        assert.equal(aa.env.SANKHYA_READONLY_REASON, '', 'read por concessão, não por token');
    }

    // cliente só API Gateway (#140): sem transporte até a #141, não pode derrubar a sessão
    {
        const saved = clientsState;
        const sv = { clientId: 'sv', name: 'SV', environment: 'producao', apiType: 'gateway', access: 'read', isProduction: true };
        clientsState = [sv, ...saved];
        const { router, spawned } = await newRouter();
        await router.init();
        // o catálogo (tools/list, instructions) sai do primeiro cliente legado, não do gateway
        assert.ok(await router.catalogChild(), 'catálogo montado');
        assert.equal(spawned[0], 'social', 'catálogo pulou o cliente gateway');
        // selecionar o gateway recusa com motivo, sem ativar nada
        const r = await router.selectClient('SV').catch((e) => ({ ok: false, text: e.message }));
        assert.equal(r.ok, false);
        assert.match(r.text, /API Gateway/);

        // só o gateway na lista (ou pin nele): init não auto-seleciona nem falha
        clientsState = [sv];
        const one = await newRouter();
        await one.router.init();
        assert.equal(one.router.activeUpstream(), null);
        assert.equal(await one.router.catalogChild(), null);
        mode = 'single'; pinnedClientId = 'sv';
        const pin = await newRouter({ oauthToken: 'smcpoauth_y' });
        await pin.router.init();
        assert.equal(pin.router.activeUpstream(), null);
        mode = 'multi'; pinnedClientId = null;
        clientsState = saved;
    }

    console.log('client-router: OK');
} finally {
    server.close();
}
