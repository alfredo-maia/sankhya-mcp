// core/portal-resolve.js
// Resolução de credencial via PORTAL (incremento 6) + OAuth (ChatGPT/claude.ai).
//
// Caminho aditivo e com fallback: quando o portal está configurado
// (PORTAL_URL + PORTAL_INTERNAL_KEY) e a conexão traz um token de agente
// (header X-Sankhya-Agent-Token), o http-server resolve o segredo chamando
// POST {PORTAL_URL}/internal/resolve. Para conectores OAuth, o Bearer é um
// access token do portal (prefixo smcpoauth_) e a resolução usa
// POST {PORTAL_URL}/internal/resolve-oauth. Sem portal/token, usa o legado.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';

const OAUTH_PREFIX = 'smcpoauth_';

export function portalConfigured() {
    return Boolean(process.env.PORTAL_URL && process.env.PORTAL_INTERNAL_KEY);
}

export function agentTokenOf(req) {
    const h = req.header('X-Sankhya-Agent-Token');
    return h && String(h).trim() ? String(h).trim() : null;
}

// O token do portal identifica este caminho; sem ele, usa-se o legado.
export function usePortal(req) {
    return portalConfigured() && Boolean(agentTokenOf(req));
}

/** Bearer que é um access token OAuth do portal (prefixo smcpoauth_). */
export function oauthTokenOf(req) {
    const h = req.header('authorization') ?? req.header('Authorization') ?? '';
    if (!h.startsWith('Bearer ')) return null;
    const tok = h.slice('Bearer '.length).trim();
    return tok.startsWith(OAUTH_PREFIX) ? tok : null;
}

export function usePortalOAuth(req) {
    return portalConfigured() && Boolean(oauthTokenOf(req));
}

function stripMge(url) {
    return String(url || '').replace(/\/+$/, '').replace(/\/mge$/i, '');
}

// POST autenticado por X-Internal-Key ao portal; devolve o Response cru.
// Reusado pelo resolve (segredos) e por outros caminhos internos (ex.: write-back
// dos nós do ativador em core/module-activation.js).
export async function callPortalInternal(pathname, payload) {
    const base = String(process.env.PORTAL_URL).replace(/\/+$/, '');
    const timeoutMs = Number(process.env.PORTAL_TIMEOUT_MS || 15000);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
        return await fetch(`${base}${pathname}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Internal-Key': String(process.env.PORTAL_INTERNAL_KEY),
            },
            body: JSON.stringify(payload),
            signal: ctl.signal,
        });
    } finally {
        clearTimeout(timer);
    }
}

async function callPortal(pathname, payload) {
    let res;
    try {
        res = await callPortalInternal(pathname, payload);
    } catch (e) {
        throw new Error(`Portal indisponível ao resolver credencial: ${e.message}`);
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!res.ok) {
        const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
        // Mensagem do portal é segura (não traz segredo); repassa só o essencial.
        throw new Error(`RESULTADO=BLOQUEADO; origem=portal; status=${res.status}; ${Array.isArray(msg) ? msg.join('; ') : msg}`);
    }
    if (!data || !data.secrets || !data.baseUrl) {
        throw new Error('Resposta do portal inválida ao resolver credencial.');
    }
    return data;
}

const callResolve = (agentToken, clientId) =>
    callPortal('/internal/resolve', { agentToken, clientId });

const callResolveOAuth = (oauthToken) =>
    callPortal('/internal/resolve-oauth', { oauthToken });

// Monta o documento (um perfil só) do ativador a partir do cadastro do cliente,
// no shape que core/activation-config.js espera em profiles[clientId]. Vazio
// quando o cliente não tem ativador cadastrado.
function activatorInline(r, clientId, baseUrl) {
    const a = r.activator;
    if (!a || !a.actionId || !a.moduleId) return '';
    const profile = {
        enabled: a.enabled === true,
        baseUrl,
        actionId: Number(a.actionId),
        activatorModuleId: Number(a.moduleId),
        masterEntity: a.masterEntity || 'DMEXE',
        cluster: a.cluster === true,
        expectedNodes: Array.isArray(a.expectedNodes) ? a.expectedNodes : [],
        activationAttempts: a.attempts === 1 ? 1 : 2,
    };
    if (a.resourceId) profile.resourceId = a.resourceId;
    return JSON.stringify({ profiles: { [clientId]: profile } });
}

// Monta o mesmo shape de agentAccess que resolveAgentProfile devolve, a partir
// do ResolveResult do portal. `seed` isola o cache por identidade+cliente+acesso.
function buildAgentAccess(r, seed, clientId) {
    const writeAllowed = r.access === 'write';
    const baseUrl = stripMge(r.baseUrl);
    const s = r.secrets || {};

    const hash = createHash('sha256').update(seed).digest('hex');
    const dir = path.join(os.homedir(), '.cache', 'sankhya-agent-env', hash);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    const isGateway = r.apiType === 'gateway';
    const env = {
        SANKHYA_TARGET: 'AGENT_ENV',
        SANKHYA_PROFILE: clientId,
        SANKHYA_DB_TYPE: '',
        SANKHYA_BASE_URL: baseUrl,
        SANKHYA_MGE_USER: s.erpUser || '',
        SANKHYA_MGE_PASS: s.erpPassword || '',
        INFISICAL_CLIENT_ID: '',
        INFISICAL_CLIENT_SECRET: '',
        SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
        SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
        SANKHYA_ALLOW_WRITE: writeAllowed ? 'true' : 'false',
        // Gateway por env (o child o lê automaticamente). Zera sempre para não
        // herdar credencial de Gateway de outro cliente/processo.
        SANKHYA_GATEWAY_CLIENT_ID: isGateway ? (s.gwClientId || '') : '',
        SANKHYA_GATEWAY_CLIENT_SECRET: isGateway ? (s.gwClientSecret || '') : '',
        SANKHYA_GATEWAY_X_TOKEN: isGateway ? (s.gwToken || '') : '',
        SANKHYA_GATEWAY_ATTACH: isGateway ? (process.env.SANKHYA_GATEWAY_ATTACH || 'reactive') : '',
        // Rótulo da rede VPN exigida pelo baseUrl (metadado; a rota do túnel é
        // de infra/host, não muda a credencial). Útil para diagnóstico/log.
        SANKHYA_VPN_NETWORK: r.vpnNetwork || '',
        // Relay de escrita de dicionário (cadastro do cliente no portal). O
        // core/relay.js lê estas duas da env do processo. Vazio = sem relay/default.
        SANKHYA_RELAY_ACTION_ID: r.relayActionId || '',
        SANKHYA_WRITE_STRATEGY: r.writeStrategy || '',
        // Ativador de eventos (cache) cadastrado no cliente. Montado como um
        // documento de um perfil só (profiles[clientId]); core/module-activation.js
        // lê daqui em vez do module-activation.config.json. Vazio = sem ativador.
        SANKHYA_MODULE_ACTIVATION_INLINE: activatorInline(r, clientId, baseUrl),
    };

    const profile = {
        company: r.name,
        environment: r.environment,
        url: r.baseUrl,
        user: s.erpUser || '',
        databaseType: '',
        apiType: r.apiType,
        vpnNetwork: r.vpnNetwork || null,
    };

    return {
        key: `portal:${clientId}:${writeAllowed ? 'write' : 'read'}:${isGateway ? 'gw' : 'legacy'}`,
        name: `portal:${r.name}/${r.environment}`,
        profile,
        env,
    };
}

// Caminho legado por token de agente + ?profile=<clientId>.
export async function resolveViaPortal(req) {
    const clientId = String(req.query.profile || '');
    if (!clientId) throw new Error('Portal: informe ?profile=<clientId> na conexão.');
    const agentToken = agentTokenOf(req);
    if (!agentToken) throw new Error('Portal: token de agente ausente (X-Sankhya-Agent-Token).');

    const r = await callResolve(agentToken, clientId);
    return buildAgentAccess(r, `${agentToken}\0${clientId}\0${r.access}`, clientId);
}

// Caminho OAuth: o cliente/ambiente vem embutido no access token (consentimento).
export async function resolveViaOAuth(req) {
    const oauthToken = oauthTokenOf(req);
    if (!oauthToken) throw new Error('Portal OAuth: access token ausente.');
    const r = await callResolveOAuth(oauthToken);
    return buildAgentAccess(r, `${oauthToken}\0${r.clientId}\0${r.access}`, r.clientId);
}
