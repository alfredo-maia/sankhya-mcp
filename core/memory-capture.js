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
const WHITELIST = new Set([
    'nomeInstancia', 'nomeTabela', 'entidade', 'instancia', 'tabela',
    'codModulo', 'codEmp', 'sequencia', 'nomeArquivo',
]);
const MAX_KEYS = 8;
const scalarOk = (v) =>
    typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length > 0 && v.length <= 60);

export function captureEntities(args) {
    const out = {};
    if (args && typeof args === 'object') {
        for (const k of Object.keys(args)) {
            if (k === 'cliente') continue;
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

export function fireCapture(ctx, name, args, result) {
    try {
        const f = ctx?.currentFeatures?.();
        if (!(f?.memory?.enabled && f?.memory?.capture)) return;
        if (!isCapturable(name, result)) return;
        const clientId = ctx.currentClientId?.();
        if (!clientId) return;
        const tokenField = ctx.identity?.kind === 'oauth'
            ? { oauthToken: ctx.identity.token }
            : { agentToken: ctx.identity?.token };
        const payload = { ...tokenField, clientId, tool: name, outcome: 'ok', entities: captureEntities(args) };
        // fire-and-forget: não await; engole erro.
        Promise.resolve(_caller('/internal/memory/capture', payload)).catch(() => {});
    } catch {
        /* best-effort — captura nunca quebra a chamada da tool */
    }
}
