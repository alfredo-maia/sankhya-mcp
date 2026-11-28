// Briefing automático de memória (P3). Monta um bloco curto de contexto com as
// notas de memória do TIME da empresa, para injetar na abertura da sessão
// (single) ou na resposta do sankhya_selecionar_cliente (multi).
//
// Gate POR EMPRESA: só quando features.memory.enabled && features.memory.briefing.
// best-effort: QUALQUER falha/timeout/recurso-off => '' (string vazia); NUNCA
// lança e NUNCA bloqueia a sessão. Reusa o endpoint provado /internal/memory/list.
import { callPortalInternal } from './portal-resolve.js';

// Seam de teste: permite injetar o chamador do portal (default = callPortalInternal).
let _caller = callPortalInternal;
export function __setPortalCaller(fn) { _caller = fn; }
export function __reset() { _caller = callPortalInternal; }

const MAX_ITEMS = 5;
const MAX_LEN = 140;

export async function memoryBriefingBlock(ctx, clientId) {
    try {
        const f = ctx?.currentFeatures?.();
        if (!clientId || !(f?.memory?.enabled && f?.memory?.briefing)) return '';
        const tokenField = ctx.identity?.kind === 'oauth'
            ? { oauthToken: ctx.identity.token }
            : { agentToken: ctx.identity?.token };
        const res = await _caller('/internal/memory/list', { ...tokenField, clientId, scope: 'team', limit: MAX_ITEMS });
        if (!res || !res.ok) return '';
        const data = await res.json().catch(() => null);
        const items = Array.isArray(data?.items) ? data.items : [];
        if (!items.length) return '';
        const lines = items
            .map((it) => `- ${String(it?.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN)}`)
            .filter((l) => l.length > 2)
            .join('\n');
        return lines ? `\n\nMEMÓRIA DA EMPRESA (notas salvas do time — contexto):\n${lines}` : '';
    } catch {
        return '';
    }
}
