// Roteamento multi-cliente por sessão (Caminho B do gateway HTTP).
//
// Uma única identidade (token de agente sem ?profile, ou access token OAuth de
// escopo amplo) atende N clientes. O cliente-alvo é escolhido em runtime por
// sankhya_selecionar_cliente; sankhya_listar_clientes mostra o que a identidade
// enxerga (lista já filtrada por concessão no portal).
//
// Trava anti-erro (ex.: "quis a Social, mandou a RM"): toda ESCRITA valida, no
// servidor, que o cliente informado == cliente ativo da sessão == concessão
// vigente (ACL re-lida a cada escrita). A confirmação por nome é só o eco
// explícito; a segurança está nesta checagem, não na obediência do modelo.

import { cadastroMudou } from './cadastro-atual.js';
import {
    myClientsVia,
    resolveViaPortalClient,
    resolveViaOAuthClient,
} from './portal-resolve.js';

export const ROUTING_TOOLS = {
    list: 'sankhya_listar_clientes',
    select: 'sankhya_selecionar_cliente',
};

export function isRoutingTool(name) {
    return name === ROUTING_TOOLS.list || name === ROUTING_TOOLS.select;
}

// Definições (schemas) das ferramentas de roteamento, injetadas no tools/list
// do gateway em modo multi. O handling fica no gateway (não vai ao filho).
export function routingToolDefs() {
    return [
        {
            name: ROUTING_TOOLS.list,
            description:
                'Lista os clientes/ambientes que você pode usar nesta sessão (já filtrados pela sua concessão). Mostra qual está ativo. Use antes de selecionar.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        },
        {
            name: ROUTING_TOOLS.select,
            description:
                'Seleciona o cliente-alvo da sessão. As demais ferramentas passam a operar nesse cliente. Toda escrita exige repetir o cliente no argumento "cliente" e ele precisa bater com o selecionado.',
            inputSchema: {
                type: 'object',
                properties: {
                    cliente: {
                        type: 'string',
                        description: 'Nome EXATO do cliente ou o clientId. Nome ambíguo é recusado — use o clientId.',
                    },
                },
                required: ['cliente'],
                additionalProperties: false,
            },
        },
    ];
}

// Acrescenta o argumento obrigatório `cliente` ao schema de uma ferramenta de
// escrita (eco explícito do alvo). Não altera o filho: o gateway remove o
// `cliente` antes de encaminhar.
export function injectClienteArg(def) {
    const schema = def.inputSchema || { type: 'object', properties: {} };
    const required = Array.isArray(schema.required) ? schema.required : [];
    return {
        ...def,
        description: `${def.description} [multi-cliente: informe "cliente" = cliente selecionado; a escrita é bloqueada se divergir].`,
        inputSchema: {
            ...schema,
            properties: {
                ...(schema.properties || {}),
                cliente: {
                    type: 'string',
                    description: 'Cliente-alvo (nome exato ou clientId). Deve ser o cliente selecionado na sessão.',
                },
            },
            required: [...new Set([...required, 'cliente'])],
        },
    };
}

// `resumo` é o que vai para a auditoria quando o texto traz a lista de empresas.
const blocked = (text, resumo) => ({ ok: false, text: `RESULTADO=BLOQUEADO; ${text}`, ...(resumo ? { resumo } : {}) });
const SEM_CLIENTE = 'nenhum cliente selecionado nesta sessão.';
const MAX_OPCOES = 40;

export { cadastroMudou };

/**
 * Cria o roteador da sessão.
 * @param identity  { agentToken } | { oauthToken }
 * @param who       resposta inicial de my-clients { mode, pinnedClientId, clients }
 * @param ensureChild  (agentAccess) => Promise<upstreamClient> — spawna/reusa o
 *                     filho keyed por agentAccess.key (provido pelo gateway).
 * @param identify  (agentAccess, upstream) => Promise: no modo API Gateway, descobre o
 *                     usuário de integração e o grava em profile.user (core/gateway-identity.js).
 */
export function createClientRouter({ identity, who, ensureChild, identify = async () => null }) {
    let clients = Array.isArray(who.clients) ? who.clients.slice() : [];
    const pinnedClientId = who.pinnedClientId || null;
    let active = null; // { item, agentAccess, upstream }
    let catalogUpstream = null; // filho só para tools/list antes da seleção

    async function refreshClients() {
        const w = await myClientsVia(identity);
        clients = Array.isArray(w.clients) ? w.clients.slice() : [];
        return clients;
    }

    async function resolveAccess(clientId) {
        return identity.oauthToken
            ? resolveViaOAuthClient(identity.oauthToken, clientId)
            : resolveViaPortalClient(identity.agentToken, clientId);
    }

    function linhaDe(c) {
        const mark = active && active.item.clientId === c.clientId ? '→ ' : '  ';
        const prod = c.isProduction ? ' ⚠PROD' : '';
        const ro = c.tokenReadOnly ? ' (token só de leitura)' : '';
        return `${mark}${c.name} — ${c.environment} · acesso ${c.access}${ro} · id=${c.clientId}${prod}`;
    }

    // Opções para uma recusa. Credencial com lista fechada de ferramentas só as vê se puder listar.
    function opcoes(lista = clients) {
        const permitidas = Array.isArray(who.allowedTools) ? who.allowedTools : null;
        if (!lista.length || (permitidas && !permitidas.includes(ROUTING_TOOLS.list))) return '';
        const resto = lista.length > MAX_OPCOES ? `\n  … e mais ${lista.length - MAX_OPCOES}; veja todos em ${ROUTING_TOOLS.list}` : '';
        return `\nClientes disponíveis:\n${lista.slice(0, MAX_OPCOES).map(linhaDe).join('\n')}${resto}`;
    }

    // A escolha é sempre da pessoa: aqui só se mostra o que falta para ela acontecer.
    async function comoEscolher() {
        const lista = await refreshClients().then(() => opcoes(), () => '');
        return ' A escolha se perde após um tempo parado ou quando o MCP é atualizado.' + (lista
            ? `${lista}\nSelecione com ${ROUTING_TOOLS.select}, pelo id. Se o pedido não diz a empresa ou o ambiente, pergunte à pessoa; não escolha por ela.`
            : ` Use ${ROUTING_TOOLS.list} e ${ROUTING_TOOLS.select} antes de operar.`);
    }

    // nome EXATO ou clientId; empate/substring nunca auto-resolve.
    function resolveRef(ref) {
        const s = String(ref || '').trim();
        if (!s) return { error: 'informe o cliente (nome exato ou clientId).', lista: opcoes() };
        const byId = clients.filter((c) => c.clientId === s);
        if (byId.length === 1) return { item: byId[0] };
        const byName = clients.filter(
            (c) => String(c.name).toLowerCase() === s.toLowerCase(),
        );
        if (byName.length === 1) return { item: byName[0] };
        if (byName.length > 1) {
            return {
                error: `nome ambíguo "${s}"; use o clientId.`, lista: opcoes(byName),
            };
        }
        return { error: `cliente "${s}" não encontrado ou sem acesso.`, lista: opcoes() };
    }

    function cardFor(item, agentAccess) {
        const p = agentAccess.profile || {};
        const write = agentAccess.env?.SANKHYA_ALLOW_WRITE === 'true';
        return (
            `✅ Cliente ativo: ${item.name} — ${String(item.environment).toUpperCase()} · ` +
            `${p.url || ''} · usuário ${p.user || ''} · acesso ${write ? 'escrita' : 'leitura'}` +
            `${item.isProduction ? ' · ⚠ PRODUÇÃO' : ''}`
        );
    }

    async function doSelect(item) {
        const agentAccess = await resolveAccess(item.clientId); // valida grant + env/segredos
        const upstream = await ensureChild(agentAccess);
        active = { item, agentAccess, upstream };
        catalogUpstream = null; // o catálogo passa a ser o filho ativo
        return active;
    }

    return {
        get mode() {
            return who.mode;
        },

        // Auto-seleciona quando não há escolha a fazer (OAuth fixo, ou 1 cliente
        // só): mantém a experiência sem fricção. Caso contrário, exige seleção.
        async init() {
            if (pinnedClientId) {
                const it = clients.find((c) => c.clientId === pinnedClientId);
                if (it) await doSelect(it);
            } else if (clients.length === 1) {
                await doSelect(clients[0]);
            }
        },

        // Filho usado apenas para tools/list e resources antes da seleção.
        async catalogChild() {
            if (active) return active.upstream;
            if (catalogUpstream) return catalogUpstream;
            if (clients.length === 0) return null;
            const agentAccess = await resolveAccess(clients[0].clientId);
            catalogUpstream = await ensureChild(agentAccess);
            return catalogUpstream;
        },

        activeUpstream() {
            return active?.upstream || null;
        },
        activeProfile() {
            return active?.agentAccess?.profile || null;
        },
        activeAgentAccess() {
            return active?.agentAccess || null;
        },
        activeName() {
            return active?.item?.name || null;
        },
        activeAccessKey() {
            return active?.agentAccess?.key || null;
        },
        // 'read' | 'write' do cliente ativo (null = nenhum selecionado).
        activeAccess() {
            return active?.agentAccess?.access || null;
        },
        // Recursos opt-in do cliente ativo (base de conhecimento, memória).
        // null = nenhum cliente ativo ou nada liberado. O http-server usa isto
        // como ctx.features no modo multi (por cliente selecionado).
        activeFeatures() {
            return active?.agentAccess?.features || null;
        },
        // Glossário da empresa do cliente ativo ([] = nenhum cliente ou sem glossário).
        activeGlossario() {
            return active?.agentAccess?.glossario || [];
        },
        // clientId (empresa) do cliente ativo. null = nenhum selecionado. Usado
        // pelas tools de memória (P2) para escopar a memória por empresa.
        activeClientId() {
            return active?.item?.clientId || null;
        },
        // Tabelas protegidas da credencial no cliente ativo (null = sem restrição).
        activeBlockedTables() {
            return active?.agentAccess?.blockedTables || null;
        },
        // Lista de ferramentas da credencial (canal WhatsApp). Vale desde a abertura da
        // sessão (my-clients), antes de qualquer cliente selecionado.
        allowedTools() {
            const a = active?.agentAccess?.allowedTools;
            const w = Array.isArray(who.allowedTools) ? who.allowedTools : null;
            if (!a && !w) return null;
            if (a && w) return a.filter((t) => w.includes(t));
            return a || w;
        },
        // Trava de telas do Sankhya do cliente ativo: {codUsu} ou null (não aplica). Com lista de
        // ferramentas do canal WhatsApp, aplica mesmo sem a marca (fecha por padrão).
        // Vínculo confirmado no meio da sessão (core/erp-vinculo.js): vale para o cliente ativo.
        setActiveErpCodUsu(codUsu) {
            if (active?.agentAccess && Number.isInteger(codUsu)) active.agentAccess.erpCodUsu = codUsu;
        },
        activeErpPermissions() {
            const a = active?.agentAccess;
            const whatsapp = Array.isArray(who.allowedTools) || Array.isArray(a?.allowedTools);
            const on = a?.erpPermissions === true || whatsapp;
            return on ? { codUsu: Number.isInteger(a?.erpCodUsu) ? a.erpCodUsu : null, canal: whatsapp ? 'whatsapp' : 'mcp' } : null;
        },
        activePermissaoDados() { return active?.agentAccess?.permissaoDados ?? null; },
        setActivePermissaoDados(p) { if (active?.agentAccess) active.agentAccess.permissaoDados = p; },
        activeMaskPersonalData() {
            return who.maskPersonalData === true || Array.isArray(who.allowedTools) || active?.agentAccess?.maskPersonalData === true;
        },

        async requireActive() {
            if (active) return { ok: true };
            return blocked(SEM_CLIENTE + await comoEscolher(), `RESULTADO=BLOQUEADO; ${SEM_CLIENTE}`);
        },

        // O que responde antes da escolha, porque não consulta o ERP. null = exige cliente.
        // O guia é o mesmo texto para qualquer cliente, então sai do filho de catálogo.
        async respostaSemCliente(name, args) {
            if (active) return null;
            if (name === 'mge_session_status') {
                return { content: [{ type: 'text', text: `Sessão aberta, ${SEM_CLIENTE} O ERP não foi consultado.${await comoEscolher()}` }] };
            }
            return name === 'mge_guia' ? (await this.catalogChild())?.callTool({ name, arguments: args }) ?? null : null;
        },

        async listClientsText() {
            await refreshClients();
            if (clients.length === 0) {
                return 'Você não tem nenhum cliente liberado. Peça a um admin para conceder acesso.';
            }
            const lines = clients.map(linhaDe);
            const head = active
                ? `Cliente ativo: ${active.item.name}.`
                : 'Nenhum cliente selecionado. Use sankhya_selecionar_cliente.';
            return `${head}\nClientes disponíveis:\n${lines.join('\n')}`;
        },

        async selectClient(ref) {
            await refreshClients(); // ACL fresca antes de ativar
            const { item, error, lista } = resolveRef(ref);
            if (error) return blocked(error + lista, `RESULTADO=BLOQUEADO; ${error}`);
            try {
                const a = await doSelect(item);
                await identify(a.agentAccess, a.upstream);
                return { ok: true, text: cardFor(a.item, a.agentAccess) };
            } catch (e) {
                return blocked(`falha ao selecionar ${item.name}: ${e.message}`);
            }
        },

        // Valida o alvo de uma ESCRITA: precisa existir, bater com o ativo e ter
        // concessão de escrita VIGENTE (ACL re-lida agora).
        async assertWriteTarget(clienteArg, ferramenta) {
            if (!active) {
                return blocked(
                    'escrita sem cliente selecionado. Use sankhya_selecionar_cliente antes de gravar.',
                );
            }
            // ACL fresca antes de tudo: concessão revogada na sessão não grava nem aparece nas opções.
            const fresh = await refreshClients();
            const cur = fresh.find((c) => c.clientId === active.item.clientId);
            if (!cur) {
                return blocked(`concessão para ${active.item.name} não existe mais.`);
            }
            const { item, error, lista } = resolveRef(clienteArg);
            if (error) return blocked(`escrita: ${error}${lista}`, `RESULTADO=BLOQUEADO; escrita: ${error}`);
            if (item.clientId !== active.item.clientId) {
                return blocked(
                    `alvo da escrita (${item.name}) ≠ sessão ativa (${active.item.name}). ` +
                        `Selecione o cliente certo com sankhya_selecionar_cliente antes de gravar.`,
                );
            }
            if (cur.access !== 'write') {
                return blocked(
                    cur.tokenReadOnly
                        ? `este token é só de leitura (escolhido ao gerá-lo no portal), embora sua concessão em ${active.item.name} permita escrita. Para gravar, gere no portal, em Conectar, um token com "Leitura e escrita".`
                        : `acesso a ${active.item.name} é "${cur.access}", não permite escrita.`,
                );
            }
            const mudou = await cadastroMudou(ferramenta, identity.oauthToken ? { kind: 'oauth', token: identity.oauthToken } : { kind: 'agent', token: identity.agentToken }, active.agentAccess);
            if (mudou) return { ok: false, text: mudou, resumo: mudou };
            return { ok: true };
        },
    };
}
