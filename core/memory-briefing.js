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
const MAX_ACTIVITY = 3; // P6c: no máx. 3 resumos de sessão recentes no briefing
const MAX_LEN = 140;

export async function memoryBriefingBlock(ctx, clientId) {
    try {
        const f = ctx?.currentFeatures?.();
        if (!clientId || !(f?.memory?.enabled && f?.memory?.briefing)) return '';
        const tokenField = ctx.identity?.kind === 'oauth'
            ? { oauthToken: ctx.identity.token }
            : { agentToken: ctx.identity?.token };
        const res = await _caller('/internal/memory/list', { ...tokenField, clientId, scope: 'team', limit: MAX_ITEMS });
        const data = res && res.ok ? await res.json().catch(() => null) : null;
        const items = Array.isArray(data?.items) ? data.items : [];
        const teamLines = items
            .map((it) => `- ${String(it?.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN)}`)
            .filter((l) => l.length > 2)
            .join('\n');
        const teamBlock = teamLines ? `\n\nMEMÓRIA DA EMPRESA (notas salvas do time — contexto):\n${teamLines}` : '';

        // P6c: atividade recente da empresa (resumos de sessão do projeto
        // `atividade`, gerados pela consolidação por sessão do P6b). Bloco curto,
        // best-effort; melhora sozinho quando a consolidação por LLM enriquecer.
        const activityBlock = await activityBlockFor(tokenField, clientId);

        return teamBlock + activityBlock;
    } catch {
        return '';
    }
}

// Bloco "Atividade recente da empresa" (P6c). Best-effort e isolado: qualquer
// falha/recurso-off => '' (não derruba o briefing de time).
async function activityBlockFor(tokenField, clientId) {
    try {
        const res = await _caller('/internal/memory/activity', { ...tokenField, clientId, limit: MAX_ACTIVITY });
        if (!res || !res.ok) return '';
        const data = await res.json().catch(() => null);
        const items = Array.isArray(data?.items) ? data.items : [];
        const lines = items
            .map((t) => `- ${String(t || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN)}`)
            .filter((l) => l.length > 2)
            .join('\n');
        return lines ? `\n\nATIVIDADE RECENTE DA EMPRESA (últimas sessões — contexto):\n${lines}` : '';
    } catch {
        return '';
    }
}
