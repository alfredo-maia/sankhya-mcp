// core/gateway.js
// Opção C: autenticação OAuth 2.0 do Gateway Sankhya e injeção do access_token
// (JWT RS256, assinado pela chave privada da Sankhya) no header `token` das
// chamadas diretas ao instance. O instance valida esse JWT com public_key.pem
// (RSA) em GatewayHelper.getPublicKey, então o token do Gateway passa na trava.
//
// IMPORTANTE (confirmado por decompilação de GatewayHelper):
//  - verifyToken(getHeader("token")) -> parseJwt -> validateToken espera o JWT
//    CRU (3 partes separadas por "."), SEM prefixo "Bearer ". Por isso o default
//    de prefixo é vazio. Use SANKHYA_GATEWAY_TOKEN_PREFIX="Bearer " só se o seu
//    ambiente exigir.
//  - Se um token presente for inválido/expirado, parseJwt lança erro MESMO com a
//    trava desligada. Por isso o modo default é "reactive": só anexamos o token
//    quando a trava é detectada, preservando as chamadas que já funcionam.
import axios from 'axios';
import { log } from './config.js';

export function gatewayConfig() {
    const clientId = process.env.SANKHYA_GATEWAY_CLIENT_ID;
    const clientSecret = process.env.SANKHYA_GATEWAY_CLIENT_SECRET;
    const xToken = process.env.SANKHYA_GATEWAY_X_TOKEN;
    if (!clientId || !clientSecret || !xToken) return null;
    return {
        clientId,
        clientSecret,
        xToken,
        authUrl: process.env.SANKHYA_GATEWAY_AUTH_URL || 'https://api.sankhya.com.br/authenticate',
        headerName: process.env.SANKHYA_GATEWAY_TOKEN_HEADER || 'token',
        headerPrefix: process.env.SANKHYA_GATEWAY_TOKEN_PREFIX || '',
        skewMs: Number(process.env.SANKHYA_GATEWAY_SKEW_MS || 15000),
        timeoutMs: Number(process.env.SANKHYA_HTTP_TIMEOUT_MS || 20000),
    };
}

export function isGatewayConfigured() {
    return gatewayConfig() !== null;
}

// "reactive" (default): anexa o token só após detectar a trava. "always": anexa em toda chamada.
export function gatewayAttachMode() {
    const m = (process.env.SANKHYA_GATEWAY_ATTACH || 'reactive').toLowerCase();
    return ['reactive', 'always'].includes(m) ? m : 'reactive';
}

let cached = null;            // { token, expMs }
let lastGate = null;          // { reason, service, at }
let lastAuth = null;          // { at, ok, error, expiresIn }

export async function getGatewayToken({ force = false } = {}) {
    const cfg = gatewayConfig();
    if (!cfg) throw new Error('Gateway não configurado (defina SANKHYA_GATEWAY_CLIENT_ID/SECRET/X_TOKEN).');
    const now = Date.now();
    if (!force && cached && (cached.expMs - cfg.skewMs) > now) return cached.token;
    const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'client_credentials',
    }).toString();
    try {
        const r = await axios.post(cfg.authUrl, body, {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-Token': cfg.xToken,
                'Accept': 'application/json',
            },
            timeout: cfg.timeoutMs,
        });
        const token = r.data?.access_token;
        const expiresIn = Number(r.data?.expires_in || 300);
        if (!token || typeof token !== 'string') throw new Error('Gateway /authenticate não retornou access_token.');
        cached = { token, expMs: now + expiresIn * 1000 };
        lastAuth = { at: now, ok: true, error: null, expiresIn };
        log({ level: 'info', tool: 'gateway', msg: 'access_token do Gateway obtido', expiresIn });
        return token;
    } catch (e) {
        lastAuth = { at: now, ok: false, error: e.response?.data ? JSON.stringify(e.response.data).slice(0, 300) : e.message, expiresIn: null };
        throw new Error(`Falha ao obter access_token do Gateway: ${e.response?.status || ''} ${e.message}`);
    }
}

export function clearGatewayToken() { cached = null; }

// Header a anexar nas chamadas diretas. Retorna null se não configurado.
export async function gatewayTokenHeader(opts) {
    const cfg = gatewayConfig();
    if (!cfg) return null;
    const token = await getGatewayToken(opts);
    return { name: cfg.headerName, value: (cfg.headerPrefix || '') + token };
}

// ───────── Identificação da trava do Gateway (para "nos identificarmos no futuro") ─────────

const GATE_SIGNATURES = [
    { re: /Bearer Token gerado pelo Autenticador/i, reason: 'TOKEN_AUSENTE' },
    { re: /n[aã]o foi gerado pelo Gateway/i, reason: 'TOKEN_NAO_DO_GATEWAY' },
    { re: /Token Informado est[aá] expirado/i, reason: 'TOKEN_EXPIRADO' },
    { re: /Token Informado .*inv[aá]lid/i, reason: 'TOKEN_INVALIDO' },
];

function extractMessage(data) {
    if (data == null) return null;
    if (typeof data === 'string') return data; // respostas XML vêm como texto
    let m = data?.statusMessage?.$ ?? data?.statusMessage;
    if (typeof m !== 'string') return null;
    const t = m.trim();
    if (/^[A-Za-z0-9+/=\s]+$/.test(t) && t.length % 4 === 0) {
        try { const d = Buffer.from(t, 'base64').toString('utf8'); if (!d.includes('�')) m = d; } catch { /* mantém */ }
    }
    return m;
}

export function gatewayGateReason(data) {
    const msg = extractMessage(data);
    if (!msg) return null;
    for (const sig of GATE_SIGNATURES) if (sig.re.test(msg)) return sig.reason;
    return null;
}

export function looksLikeGatewayGate(data) {
    return gatewayGateReason(data) !== null;
}

export function noteGate(data, service) {
    const reason = gatewayGateReason(data);
    if (reason) lastGate = { reason, service: service || null, at: Date.now() };
    return reason;
}

// Snapshot para diagnóstico/tool: como "nos identificamos isso no futuro".
export function gatewayStatus() {
    const cfg = gatewayConfig();
    const now = Date.now();
    return {
        configured: cfg !== null,
        attachMode: gatewayAttachMode(),
        authUrl: cfg?.authUrl || null,
        tokenHeader: cfg?.headerName || null,
        tokenCached: cached !== null,
        tokenExpiresInMs: cached ? Math.max(0, cached.expMs - now) : null,
        lastAuth,
        lastGateDetected: lastGate,
        gateCurrentlyKnownActive: lastGate !== null,
    };
}
