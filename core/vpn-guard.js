// ───────────────────────── VPN do cliente (uma por vez) ─────────────────────────
// O servidor mantém UMA VPN FortiGate por vez (issue #117): o admin escolhe qual
// no portal (Redes VPN → Testar). Clientes diferentes podem ter a mesma faixa de
// LAN (ex.: 192.168.100.x), então o IP do ERP de um cliente pode responder pela
// VPN de OUTRO. Antes de qualquer login no ERP, confirmamos com o portal que a
// VPN deste cliente é a ativa; se não for, recusamos com mensagem clara (e não
// mandamos a senha deste cliente para o ERP de outro).
//
// Só age quando o cliente está vinculado a uma VPN (SANKHYA_VPN_NETWORK, vindo
// do resolve do portal). Consulta ao vivo porque a VPN pode ser trocada depois
// que a sessão abriu. Falha fechado: sem resposta do portal, não loga.
import { callPortalInternal } from './portal-resolve.js';

const CACHE_MS = 5000;
let cache = null; // { at, status, label }

export function vpnInactiveMessage(label) {
    return `Este cliente usa a VPN "${label}", que não está ativa agora (uma VPN por vez). ` +
        'Um admin precisa ativá-la no portal, em Redes VPN (botão Testar). Login no ERP não tentado.';
}

/** Lança se o cliente depende de uma VPN que não é a ativa. No-op sem VPN. */
export async function assertClientVpnActive({ env = process.env, call = callPortalInternal, now = Date.now } = {}) {
    const label = env.SANKHYA_VPN_NETWORK;
    const clientId = env.SANKHYA_PROFILE;
    if (!label || !clientId || !env.PORTAL_URL) return;
    if (cache && cache.clientId === clientId && now() - cache.at < CACHE_MS) {
        return check(cache.status, cache.label || label);
    }
    let body;
    try {
        const res = await call('/internal/vpn/client-status', { clientId });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        body = await res.json();
    } catch (e) {
        throw new Error(`Não foi possível confirmar se a VPN "${label}" deste cliente está ativa (${e.message}). Login no ERP não tentado.`);
    }
    cache = { at: now(), clientId, status: body?.status ?? null, label: body?.vpnNetwork ?? label };
    return check(cache.status, cache.label);
}

function check(status, label) {
    if (status === 'inactive') throw new Error(vpnInactiveMessage(label));
}

/** Só para testes. */
export function _resetVpnGuardCache() {
    cache = null;
}
