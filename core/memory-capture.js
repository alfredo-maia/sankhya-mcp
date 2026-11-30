// Captura automática de memória (P4). Após uma ferramenta de ESCRITA do ERP
// retornar com sucesso, dispara (SEM bloquear) uma observação estrutural para o
// portal, que grava no projeto do time da empresa.
//
// Gate POR EMPRESA: features.memory.enabled && features.memory.capture.
// best-effort: fire-and-forget, engole qualquer erro, NUNCA bloqueia a tool.
// SEGURANÇA: só chaves estruturais da whitelist e valores escalares curtos —
// NUNCA SQL, payload, texto livre ou credenciais.
import { callPortalInternal } from './portal-resolve.js';
import { READ_TOOLS } from './tool-policy.js';

let _caller = callPortalInternal;
export function __setPortalCaller(fn) { _caller = fn; }
export function __reset() { _caller = callPortalInternal; }

// Chaves de argumento seguras para observação (identificam a atividade, não o dado).
// Chaves de argumento ESTRUTURAIS (identificam a atividade, não o dado gravado).
// Ampliada com nomes reais das tools de escrita do ERP (ex.: `chave` do
// mge_pref_salvar, codigos de nota/produto/parceiro/TOP). NUNCA inclui o VALOR
// gravado, SQL, payload ou credencial — esses ficam de fora por desenho.
const WHITELIST = new Set([
    // dicionário/tela/módulo
    'nomeInstancia', 'nomeTabela', 'entidade', 'instancia', 'tabela',
    'codModulo', 'nomeArquivo', 'chave',
    // movimento/cadastro do ERP (identificadores)
    'codEmp', 'nuNota', 'codProd', 'codParc', 'codTOP', 'codNat',
    'serie', 'sequencia', 'codUsu', 'codCenCus', 'tipoMovimento',
    'operacao', 'acao',
]);
// Nunca capturar estas, mesmo que escalares (são dado/segredo, não estrutura).
const DENY = new Set(['valor', 'sql', 'payload', 'requestBody', 'senha', 'password', 'token', 'pass']);
const MAX_KEYS = 8;
const scalarOk = (v) =>
    typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length > 0 && v.length <= 60);

export function captureEntities(args) {
    const out = {};
    if (args && typeof args === 'object') {
        for (const k of Object.keys(args)) {
            if (k === 'cliente' || DENY.has(k)) continue;
            if (WHITELIST.has(k) && scalarOk(args[k])) {
                out[k] = args[k];
                if (Object.keys(out).length >= MAX_KEYS) break;
            }
        }
    }
    return out;
}

// Decide se a tool é capturável: só ESCRITA do ERP, em sucesso. (ajuda/memória/
// roteamento/upload já foram interceptados antes; aqui `name` é tool do ERP.)
export function isCapturable(name, result) {
    return !READ_TOOLS.has(name) && !result?.isError;
}

// Campo de token conforme a identidade da sessão (agent vs oauth).
function tokenField(ctx) {
    return ctx?.identity?.kind === 'oauth'
        ? { oauthToken: ctx.identity.token }
        : { agentToken: ctx?.identity?.token };
}

// Envia uma observação ao portal (fire-and-forget). `tool`/`args` só para
// eventos de conteúdo (post-tool-use); eventos de lifecycle (session-start/
// session-end) vão sem eles. session_id estável por sessão×empresa
// (ctx.uploadOwner = UUID da sessão MCP), no workspace ISOLADO da empresa.
function sendObserve(ctx, clientId, event, name, args) {
    const payload = {
        ...tokenField(ctx),
        clientId,
        sessionId: `${ctx.uploadOwner}:${clientId}`,
        event,
    };
    if (name) payload.tool = name;
    if (args) payload.entities = captureEntities(args);
    // fire-and-forget: não await; engole erro.
    Promise.resolve(_caller('/internal/memory/observe', payload)).catch(() => {});
}

// P6b: abre a sessão de memória da empresa UMA vez (session-start) antes da 1ª
// observação de conteúdo. O ai-memory seta started_at e passa a acumular as
// observações desta sessão sob ela. Rastreado em ctx._memStarted (por empresa,
// já que no multi uma sessão MCP pode tocar várias empresas).
function ensureSessionStart(ctx, clientId) {
    if (!ctx._memStarted) ctx._memStarted = new Set();
    if (ctx._memStarted.has(clientId)) return;
    ctx._memStarted.add(clientId);
    sendObserve(ctx, clientId, 'session-start', null, null);
}

export function fireCapture(ctx, name, args, result) {
    try {
        const f = ctx?.currentFeatures?.();
        if (!(f?.memory?.enabled && f?.memory?.capture)) return;
        if (!isCapturable(name, result)) return;
        const clientId = ctx.currentClientId?.();
        if (!clientId) return;
        // P6b: garante o session-start desta empresa antes da 1ª observação.
        ensureSessionStart(ctx, clientId);
        // P6: observação de conteúdo da escrita ERP (resumo estrutural no portal).
        sendObserve(ctx, clientId, 'post-tool-use', name, args);
    } catch {
        /* best-effort — captura nunca quebra a chamada da tool */
    }
}

// P6b: encerra, no fim da sessão MCP (transport.onclose), TODAS as sessões de
// memória que foram abertas (uma por empresa tocada). O session-end faz o
// ai-memory marcar ended_at e consolidar a sessão numa página de resumo
// (scheduler assíncrono) no projeto `atividade` da empresa. Idempotente:
// limpa o conjunto, então um close repetido não reenvia. Best-effort: nunca
// lança (o close da sessão não pode quebrar).
export function fireSessionEndAll(ctx) {
    try {
        const started = ctx?._memStarted;
        if (!started || started.size === 0) return;
        for (const clientId of started) sendObserve(ctx, clientId, 'session-end', null, null);
        started.clear();
    } catch {
        /* best-effort — o fim da sessão nunca quebra */
    }
}
