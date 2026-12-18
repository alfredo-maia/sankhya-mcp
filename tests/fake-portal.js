// Portal falso para os testes do gateway HTTP (não é um *.test.js).
// Implementa a API interna que o MCP usa: /internal/my-clients, /internal/resolve
// e o write-back de nós do ativador. Tokens e clientes são definidos pelo teste.
import http from 'node:http';
import { once } from 'node:events';

export const INTERNAL_KEY = 'chave-interna-de-teste-123456';

/**
 * @param {{ clients: Record<string, object>, tokens: Record<string, Record<string, 'read'|'write'>> }} state
 *   clients: clientId -> { name, environment, baseUrl, apiType?, databaseType?, activator?, glossario?, secrets? }
 *   tokens:  token -> { clientId: access }
 */
export async function startFakePortal(state) {
    const calls = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
            const send = (status, data) => {
                res.writeHead(status, { 'content-type': 'application/json' });
                res.end(JSON.stringify(data));
            };
            if (req.headers['x-internal-key'] !== INTERNAL_KEY) return send(401, { message: 'X-Internal-Key inválida' });
            const dto = JSON.parse(body || '{}');
            calls.push({ path: req.url, dto });
            if (/^\/internal\/clients\/[^/]+\/activator-nodes$/.test(req.url)) return send(200, { expectedNodes: dto.nodes || [] });
            const grants = state.tokens[dto.agentToken];
            if (!grants) return send(401, { message: 'token de agente inválido ou expirado' });
            if (req.url === '/internal/check') return send(200, { ok: true, stepUp: state.stepUp?.[dto.agentToken] ?? null });
            if (req.url === '/internal/my-clients') {
                return send(200, {
                    mode: 'multi', pinnedClientId: null,
                    clients: Object.entries(grants).map(([clientId, access]) => {
                        const c = state.clients[clientId];
                        return { clientId, name: c.name, environment: c.environment, apiType: c.apiType || 'legacy',
                            access, isProduction: /produ/i.test(c.environment) };
                    }),
                });
            }
            if (req.url === '/internal/resolve') {
                const access = grants[dto.clientId];
                const c = state.clients[dto.clientId];
                if (!access || !c) return send(403, { message: 'sem concessão para este cliente' });
                return send(200, {
                    clientId: dto.clientId, name: c.name, environment: c.environment, baseUrl: c.baseUrl,
                    apiType: c.apiType || 'legacy', databaseType: c.databaseType ?? null, access,
                    activator: c.activator ?? null,
                    ...(c.glossario ? { glossario: c.glossario } : {}),
                    secrets: c.secrets || { erpUser: 'mcp', erpPassword: 'senha-ficticia-de-teste' },
                });
            }
            return send(404, { message: 'rota desconhecida' });
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
        url: `http://127.0.0.1:${server.address().port}`,
        env: { PORTAL_URL: `http://127.0.0.1:${server.address().port}`, PORTAL_INTERNAL_KEY: INTERNAL_KEY },
        calls,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}
