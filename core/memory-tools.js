// core/memory-tools.js
// Ferramentas MCP de memória (P2) — agregadas no gateway, independem do filho ERP.
//
// O http-server já faz o gate por empresa (features.memory.enabled) e já resolve
// o clientId. Este módulo só monta o corpo e repassa a identidade (token de
// agente ou OAuth) + clientId ao PORTAL, que re-deriva o usuário e opera no
// ai-memory em nome dele. Nada aqui toca o ERP nem o ai-memory direto.
//
// Contrato (nomes exatos — o http-server depende):
//   isMemoryTool(name)                  → boolean
//   memoryToolDefs()                    → ToolDef[] (estáticas, SEM rede)
//   handleMemoryCall(name, args, memCtx)→ Promise<CallToolResult>
// memCtx = { kind:'agent'|'oauth', token, clientId }
//
// Transporte: callPortalInternal(path, body) do portal-resolve faz POST com
// X-Internal-Key e devolve o Response cru. NÃO logar token.

import { callPortalInternal } from './portal-resolve.js';

// Fábrica do caller do portal; sobrescrevível em teste (ver __setPortalCaller).
let _portalCaller = callPortalInternal;

// ── Nomes das 4 tools e mapeamento para os endpoints internos do portal ───────

const LEMBRAR = 'sankhya_memoria_lembrar';
const RECUPERAR = 'sankhya_memoria_recuperar';
const LISTAR = 'sankhya_memoria_listar';
const ESQUECER = 'sankhya_memoria_esquecer';

const TOOL_NAMES = new Set([LEMBRAR, RECUPERAR, LISTAR, ESQUECER]);

// ── Shape MCP de resultado (igual ao textResult de http-server/client-router) ──

function textResult(text, isError = false) {
    return isError
        ? { isError: true, content: [{ type: 'text', text }] }
        : { content: [{ type: 'text', text }] };
}

// ── API pública ───────────────────────────────────────────────────────────────

// boolean: a ferramenta é uma das 4 de memória?
export function isMemoryTool(name) {
    return typeof name === 'string' && TOOL_NAMES.has(name);
}

// ToolDef[]: definições estáticas (name, description pt-BR, inputSchema JSON
// Schema puro). Nunca toca a rede.
export function memoryToolDefs() {
    return [
        {
            name: LEMBRAR,
            description:
                'Salva uma memória durável do usuário para este cliente. Use para registrar preferências, decisões, convenções ou contexto que deva persistir entre sessões. Por padrão é pessoal; marque equipe=true para compartilhar com o time do cliente.',
            inputSchema: {
                type: 'object',
                properties: {
                    texto: {
                        type: 'string',
                        description: 'Conteúdo a memorizar (obrigatório).',
                    },
                    equipe: {
                        type: 'boolean',
                        description: 'true salva na memória do time (compartilhada); false/ausente salva na pessoal.',
                    },
                },
                required: ['texto'],
                additionalProperties: false,
            },
        },
        {
            name: RECUPERAR,
            description:
                'Busca memórias relevantes do usuário (pessoais e do time) para este cliente a partir de uma consulta em linguagem natural. Use antes de responder algo que possa depender de contexto já memorizado.',
            inputSchema: {
                type: 'object',
                properties: {
                    consulta: {
                        type: 'string',
                        description: 'Texto da busca em linguagem natural (obrigatório).',
                    },
                    limite: {
                        type: 'integer',
                        description: 'Máximo de resultados a retornar (opcional).',
                    },
                },
                required: ['consulta'],
                additionalProperties: false,
            },
        },
        {
            name: LISTAR,
            description:
                'Lista as memórias salvas do usuário para este cliente. Por padrão lista as pessoais; marque equipe=true para listar as do time.',
            inputSchema: {
                type: 'object',
                properties: {
                    equipe: {
                        type: 'boolean',
                        description: 'true lista a memória do time; false/ausente lista a pessoal.',
                    },
                    limite: {
                        type: 'integer',
                        description: 'Máximo de itens a listar (opcional).',
                    },
                },
                required: [],
                additionalProperties: false,
            },
        },
        {
            name: ESQUECER,
            description:
                'Remove uma memória pelo seu id (obtido em recuperar/listar). A remoção é definitiva. ' +
                'Sem "equipe", tenta na memória pessoal e, não achando, na do time. Use equipe=true para remover direto da memória do time.',
            inputSchema: {
                type: 'object',
                properties: {
                    id: {
                        type: 'string',
                        description: 'Identificador da memória a remover (obrigatório).',
                    },
                    equipe: {
                        type: 'boolean',
                        description: 'true remove da memória do time (exige acesso de escrita). Padrão: pessoal, com fallback para o time.',
                    },
                },
                required: ['id'],
                additionalProperties: false,
            },
        },
    ];
}

// Promise<CallToolResult>: monta o corpo, chama o portal e formata a resposta.
// - Erro "limpo" do portal (res não-ok com mensagem): textResult(msg, true) — não lança.
// - Falha de transporte (fetch lança/timeout): propaga (o http-server tem try/catch).
export async function handleMemoryCall(name, args, memCtx) {
    const a = args || {};
    const ctx = memCtx || {};
    const ident = tokenField(ctx);

    if (name === LEMBRAR) {
        const body = {
            ...ident,
            clientId: ctx.clientId,
            scope: a.equipe ? 'team' : 'personal',
            text: a.texto,
        };
        return finish('/internal/memory/remember', body, formatRemember);
    }
    if (name === RECUPERAR) {
        const body = {
            ...ident,
            clientId: ctx.clientId,
            query: a.consulta,
            limit: a.limite,
        };
        return finish('/internal/memory/recall', body, formatRecall);
    }
    if (name === LISTAR) {
        const body = {
            ...ident,
            clientId: ctx.clientId,
            scope: a.equipe ? 'team' : 'personal',
            limit: a.limite,
        };
        return finish('/internal/memory/list', body, (d) => formatList(d, a.equipe ? 'team' : 'personal'));
    }
    if (name === ESQUECER) {
        const body = {
            ...ident,
            clientId: ctx.clientId,
            id: a.id,
            // equipe=true força o escopo time; sem isso, a fachada tenta pessoal→time.
            ...(a.equipe === true ? { scope: 'team' } : {}),
        };
        return finish('/internal/memory/forget', body, formatForget);
    }
    // Defensivo: o http-server só despacha quando isMemoryTool é true.
    return textResult(`Ferramenta de memória desconhecida: ${name}`, true);
}

// ── Interno ───────────────────────────────────────────────────────────────────

// Campo do token conforme a identidade: agente → agentToken; OAuth → oauthToken.
function tokenField(ctx) {
    return ctx.kind === 'oauth' ? { oauthToken: ctx.token } : { agentToken: ctx.token };
}

// Chama o portal, lê o Response cru e formata. Erro limpo do portal vira
// textResult(msg, true). Transporte com exceção propaga.
async function finish(path, body, format) {
    const res = await _portalCaller(path, body);
    const { ok, status, data, raw } = await readResponse(res);
    if (!ok) {
        return textResult(portalMessage(data, raw, status), true);
    }
    return textResult(format(data || {}));
}

// Lê o Response uma vez (texto) e tenta JSON — espelha o padrão do portal-resolve.
async function readResponse(res) {
    const ok = !!(res && res.ok);
    const status = res ? res.status : 0;
    let raw = '';
    try {
        raw = res && typeof res.text === 'function' ? await res.text() : '';
    } catch {
        raw = '';
    }
    let data = null;
    if (raw) {
        try {
            data = JSON.parse(raw);
        } catch {
            data = null;
        }
    }
    return { ok, status, data, raw };
}

// Mensagem de erro segura do portal (não traz segredo). message/error pode ser
// string ou array; cai para o corpo cru e, por fim, o status HTTP.
function portalMessage(data, raw, status) {
    const m = data && (data.message || data.error);
    if (Array.isArray(m)) return m.filter(Boolean).join('; ') || `Falha na memória (HTTP ${status}).`;
    if (typeof m === 'string' && m.trim()) return m.trim();
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
    return `Falha na memória (HTTP ${status}).`;
}

// ── Formatação pt-BR das respostas de sucesso ─────────────────────────────────

function formatRemember(d) {
    const id = d.id != null ? String(d.id) : '';
    return id ? `Memória salva. (id: ${id})` : 'Memória salva.';
}

function formatForget(d) {
    // A fachada devolve { deleted, scope }. Só confirma quando removeu de fato —
    // antes dizia "removida" sempre (sucesso falso, mesmo sem apagar nada).
    if (d && d.deleted) {
        const onde = d.scope === 'team' ? 'do time' : 'pessoal';
        return `Memória removida (${onde}).`;
    }
    return 'Não encontrei essa memória para remover. Confira o id (de recuperar/listar); se for do time, tente com equipe=true.';
}

function formatRecall(d) {
    const items = itemsOf(d);
    if (!items.length) return 'Nenhuma memória encontrada para a consulta.';
    const linhas = items.map((it, i) => `${i + 1}. [${origem(it)}] ${trecho(it)}${idSuffix(it)}`);
    return `Memórias encontradas (${items.length}):\n${linhas.join('\n')}`;
}

function formatList(d, scope) {
    const items = itemsOf(d);
    const alvo = scope === 'team' ? 'do time' : 'pessoais';
    if (!items.length) return `Nenhuma memória ${alvo}.`;
    const linhas = items.map((it, i) => `${i + 1}. [${origem(it)}] ${trecho(it)}${idSuffix(it)}`);
    return `Memórias ${alvo} (${items.length}):\n${linhas.join('\n')}`;
}

// Normaliza a lista de itens de recall/list (aceita results/items/memories/array).
function itemsOf(d) {
    if (Array.isArray(d)) return d;
    for (const k of ['results', 'items', 'memories', 'data']) {
        if (Array.isArray(d[k])) return d[k];
    }
    return [];
}

// Origem legível: team → time; personal/default → pessoal.
function origem(it) {
    const s = it && (it.scope || it.origin);
    return s === 'team' ? 'time' : 'pessoal';
}

// Trecho do item (text/snippet/excerpt/trecho).
function trecho(it) {
    const t = it && (it.text || it.snippet || it.excerpt || it.trecho);
    return typeof t === 'string' && t.trim() ? t.trim() : '(sem texto)';
}

function idSuffix(it) {
    const id = it && it.id != null ? String(it.id) : '';
    return id ? ` (id: ${id})` : '';
}

// ── Pontos de injeção para teste (não usados em produção) ─────────────────────

export function __setPortalCaller(fn) {
    _portalCaller = typeof fn === 'function' ? fn : callPortalInternal;
}

export function __reset() {
    _portalCaller = callPortalInternal;
}
