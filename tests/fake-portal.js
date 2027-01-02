// Portal falso para os testes do gateway HTTP (não é um *.test.js).
// Implementa a API interna que o MCP usa: /internal/my-clients, /internal/resolve,
// os relatórios salvos (/internal/receitas/*) e o write-back de nós do ativador.
// Tokens e clientes são definidos pelo teste.
import http from 'node:http';
import { once } from 'node:events';

export const INTERNAL_KEY = 'chave-interna-de-teste-123456';

/**
 * @param {{ clients: Record<string, object>, tokens: Record<string, Record<string, 'read'|'write'>> }} state
 *   clients: clientId -> { name, environment, baseUrl, apiType?, databaseType?, activator?, glossario?, secrets? }
 *   tokens:  token -> { clientId: access }
 *   users?:  token -> userId (dono das receitas; padrão: o próprio token)
 *   admins?: tokens de admin do portal (podem salvar receita da empresa)
 *   allowedTools?: token -> lista de ferramentas do canal (token do WhatsApp)
 *   permissaoDados?: clientId -> { dadosPessoais, folha } (o que a pessoa recebe na conversa)
 *   foraDoAr?: true = a reconferência da sessão responde 503
 *   registroFalha?: 'erro' (a auditoria responde 500) | 'rede' (a conexão cai)
 *   conversas?: userId -> clientId -> [{ data, pergunta, resposta }] (histórico do WhatsApp)
 */
export async function startFakePortal(state) {
    const calls = [];
    const receitas = []; // { id, clientId, userId, nome, descricao, escopo, passos, observacoes, usos, ultimoUso }
    let seq = 0;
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
            if (req.url === '/internal/check') {
                // a decisão é de agora; a resposta pode demorar no caminho
                if (state.foraDoAr) return send(503, { message: 'fora do ar' });
                const r = { ok: true, stepUp: state.stepUp?.[dto.agentToken] ?? null, permissaoDados: state.permissaoDados?.[dto.clientId] ?? null };
                return state.checkDelayMs ? void setTimeout(() => send(200, r), state.checkDelayMs) : send(200, r);
            }
            if (req.url === '/internal/tool-call' && state.registroFalha) return state.registroFalha === 'rede' ? req.socket.destroy() : send(500, { message: 'banco fora' });
            if (req.url === '/internal/tool-call') return send(200, { ok: true });
            if (req.url === '/internal/my-clients') {
                return send(200, {
                    mode: 'multi', pinnedClientId: null,
                    ...(state.allowedTools?.[dto.agentToken] ? { allowedTools: state.allowedTools[dto.agentToken], maskPersonalData: true } : {}),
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
                    ...(c.features ? { features: c.features } : {}),
                    ...(state.permissaoDados ? { permissaoDados: state.permissaoDados[dto.clientId] ?? null } : {}),
                    ...(c.erpPermissions ? { erpPermissions: true } : {}),
                    ...(Number.isInteger(c.erpCodUsu) ? { erpCodUsu: c.erpCodUsu } : {}),
                    ...(state.allowedTools?.[dto.agentToken] ? { allowedTools: state.allowedTools[dto.agentToken], maskPersonalData: true } : {}),
                    secrets: c.secrets || { erpUser: 'mcp', erpPassword: 'senha-ficticia-de-teste' },
                });
            }
            if (req.url === '/internal/conversas/buscar') {
                // como o portal: só o token do WhatsApp; a pessoa sai do token, a empresa precisa estar no alcance
                if (!state.allowedTools?.[dto.agentToken]) return send(403, { message: 'O histórico de conversas só está disponível no assistente do WhatsApp.' });
                if (!grants[dto.clientId]) return send(403, { message: 'sem concessão para este cliente' });
                const userId = state.users?.[dto.agentToken] ?? dto.agentToken;
                const termos = String(dto.q || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\W+/).filter((w) => w.length >= 4);
                const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                const itens = (state.conversas?.[userId]?.[dto.clientId] ?? [])
                    .filter((x) => !termos.length || termos.some((w) => norm(`${x.pergunta} ${x.resposta}`).includes(w)))
                    .slice(0, 5);
                return send(200, { ativa: true, itens });
            }
            if (req.url.startsWith('/internal/receitas/')) {
                // A pessoa sai SÓ do token; a empresa precisa estar no alcance dele.
                if (!grants[dto.clientId]) return send(403, { message: 'sem concessão para este cliente' });
                const userId = state.users?.[dto.agentToken] ?? dto.agentToken;
                const admin = (state.admins || []).includes(dto.agentToken);
                const visivel = (r) => r.clientId === dto.clientId && (r.escopo === 'empresa' || r.userId === userId);
                const achar = () => receitas.find((r) => r.id === dto.id && visivel(r));
                const acao = req.url.slice('/internal/receitas/'.length);
                if (acao === 'listar') {
                    return send(200, { itens: receitas.filter(visivel).sort((a, b) => b.usos - a.usos)
                        .map((r) => ({ id: r.id, nome: r.nome, descricao: r.descricao, escopo: r.escopo, usos: r.usos, ultimoUso: r.ultimoUso, minha: r.userId === userId })) });
                }
                if (acao === 'ler') {
                    const r = achar();
                    if (!r) return send(404, { message: 'relatório não encontrado' });
                    const { clientId: _c, userId: dono, ...resto } = r;
                    return send(200, { ...resto, minha: dono === userId });
                }
                if (acao === 'usar') {
                    const r = achar();
                    if (!r) return send(404, { message: 'relatório não encontrado' });
                    r.usos += 1; r.ultimoUso = new Date().toISOString();
                    return send(200, { usos: r.usos });
                }
                if (acao === 'apagar') {
                    const r = achar();
                    if (!r) return send(404, { message: 'relatório não encontrado' });
                    receitas.splice(receitas.indexOf(r), 1);
                    return send(200, { apagada: true });
                }
                if (acao === 'salvar') {
                    const escopo = dto.escopo || 'pessoal';
                    if (escopo === 'empresa' && !admin) return send(403, { message: 'Só o administrador do portal salva relatório para a empresa toda; salve como pessoal.' });
                    const campos = { nome: dto.nome, descricao: dto.descricao, escopo, passos: dto.passos, observacoes: dto.observacoes || '' };
                    if (dto.id) {
                        const r = achar();
                        if (!r) return send(404, { message: 'relatório não encontrado' });
                        Object.assign(r, campos);
                        return send(200, { id: r.id, criada: false });
                    }
                    const r = { id: `rec-${++seq}`, clientId: dto.clientId, userId, ...campos, usos: 0, ultimoUso: null };
                    receitas.push(r);
                    return send(200, { id: r.id, criada: true });
                }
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
        receitas,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}
