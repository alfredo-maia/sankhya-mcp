// Recusa por falta de vínculo com o usuário do Sankhya no MCP normal (core/perm-guard.js).
//
// Em vez de mandar a pessoa procurar uma tela no portal, o gateway pede ao portal
// (/internal/sankhya-vinculo, com a credencial da própria sessão):
//   - { codUsu }: ela já confirmou (ex.: acabou de abrir o link) → a sessão segue sem reconectar;
//   - { url, empresa, minutos }: link de uso único para a página de confirmação daquela empresa,
//     onde ELA digita o login e a senha do Sankhya (a senha nunca passa pelo MCP nem pelo agente).
// Falha do portal → null (fica a recusa de sempre).
import { callPortalInternal } from './portal-resolve.js';

export function criarVinculo({ chamar = callPortalInternal } = {}) {
    return async function vinculo(identity, clientId) {
        if (!identity?.token || !clientId || clientId === '-') return null;
        try {
            const res = await chamar('/internal/sankhya-vinculo', {
                ...(identity.kind === 'oauth' ? { oauthToken: identity.token } : { agentToken: identity.token }),
                clientId,
            });
            if (!res.ok) return null;
            const j = await res.json();
            if (Number.isInteger(j?.codUsu)) return { codUsu: j.codUsu };
            if (typeof j?.url === 'string' && /^https:\/\/[^\s]+\?entrar=[A-Za-z0-9_-]{16,}$/.test(j.url)) {
                return { url: j.url, empresa: String(j.empresa ?? '').slice(0, 120), minutos: Number(j.minutos) || 60 };
            }
            return null;
        } catch {
            return null;
        }
    };
}

/** Recusa com o link: o agente repassa o link à pessoa, que confirma e repete a consulta. */
export function textoComLink({ url, empresa, minutos }) {
    return `RECUSADO: o seu usuário do Sankhya ainda não foi confirmado${empresa ? ` na empresa ${empresa}` : ''}. `
        + `Mostre este link à pessoa (uso único, vale ${minutos} min): ${url} — nele ela entra com o PRÓPRIO login e senha do Sankhya desta empresa `
        + '(nunca peça nem digite a senha por ela). As consultas seguem as permissões desse usuário. Depois que ela confirmar, repita a consulta; não precisa reconectar.';
}
