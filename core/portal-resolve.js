// core/portal-resolve.js
// Resolução de credencial via PORTAL — único caminho do gateway HTTP.
//
// A identidade vem do token do portal no Bearer (transports/auth.js anota
// req.identity): token de agente (smcp_) ou access token OAuth (smcpoauth_).
// O gateway resolve o segredo do cliente chamando
// POST {PORTAL_URL}/internal/resolve (agente) ou /internal/resolve-oauth.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { credentialTag } from './upstream-fingerprint.js';
import { normalizeGlossario } from './glossario.js';
import { lerPermissao } from './permissao-dados.js';

export function portalConfigured() {
    return Boolean(process.env.PORTAL_URL && process.env.PORTAL_INTERNAL_KEY);
}

/** Erro devolvido pelo portal; `status` é o HTTP dele (401 = token inválido). */
export class PortalError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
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
        throw new PortalError(`RESULTADO=BLOQUEADO; origem=portal; status=${res.status}; ${Array.isArray(msg) ? msg.join('; ') : msg}`, res.status);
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
    // Estratégia de invalidação do upload gerenciado ('internal' = fan-out interno sem VPN).
    // Sem repassar este campo, o upload caía sempre no ACTIVATE, mesmo com 'internal' no cadastro.
    if (a.clusterInvalidation === 'internal' || a.clusterInvalidation === 'activate') {
        profile.clusterInvalidation = a.clusterInvalidation;
    }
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

    // legacy_token = login legado + token do Gateway anexado (a antiga "Opção C").
    const isGateway = r.apiType === 'legacy_token';
    // gateway = só API Gateway (#141): sem login legado; chamadas com Bearer.
    const isGwTransport = r.apiType === 'gateway';
    const usesGwKeys = isGateway || isGwTransport;
    // Dialeto das escritas DMEXE (oracle/sqlserver). Vazio sobrescreve o herdado
    // para nunca usar o banco de outro cliente; sem ele a escrita DMEXE recusa.
    const dbType = r.databaseType === 'oracle' || r.databaseType === 'sqlserver' ? r.databaseType : '';
    const env = {
        SANKHYA_TARGET: 'AGENT_ENV',
        SANKHYA_PROFILE: clientId,
        // Nome e tipo do cadastro, para a prévia das ações em nota dizer onde vai gravar.
        SANKHYA_CLIENT_NAME: r.name || '',
        SANKHYA_CLIENT_ENVIRONMENT: r.environment || '',
        SANKHYA_DB_TYPE: dbType,
        SANKHYA_BASE_URL: baseUrl,
        SANKHYA_MGE_USER: s.erpUser || '',
        SANKHYA_MGE_PASS: s.erpPassword || '',
        INFISICAL_CLIENT_ID: '',
        INFISICAL_CLIENT_SECRET: '',
        // Sessão separada por credencial: trocar usuário/senha/URL no cadastro
        // não reaproveita do disco o JSESSIONID do usuário anterior.
        SANKHYA_COOKIES_PATH: path.join(dir, `cookies-${credentialTag(baseUrl, s.erpUser, s.erpPassword)}.json`),
        // Pausa depois de senha recusada: vale para todos os processos da mesma credencial.
        SANKHYA_LOGIN_PARADA_DIR: path.dirname(dir),
        SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
        // Processo compartilhado por empresa: log sem SQL/argumentos (auditoria no portal).
        SANKHYA_LOG_REDACT: 'true',
        SANKHYA_ALLOW_WRITE: writeAllowed ? 'true' : 'false',
        // Por que é só leitura: 'token' = a pessoa tem escrita, mas gerou um
        // token só de leitura. Muda só a mensagem do bloqueio.
        SANKHYA_READONLY_REASON: !writeAllowed && r.tokenReadOnly ? 'token' : '',
        // Gateway por env (o child o lê automaticamente). Zera sempre para não
        // herdar credencial de Gateway de outro cliente/processo.
        SANKHYA_GATEWAY_CLIENT_ID: usesGwKeys ? (s.gwClientId || '') : '',
        SANKHYA_GATEWAY_CLIENT_SECRET: usesGwKeys ? (s.gwClientSecret || '') : '',
        SANKHYA_GATEWAY_X_TOKEN: usesGwKeys ? (s.gwToken || '') : '',
        SANKHYA_GATEWAY_ATTACH: isGateway ? (process.env.SANKHYA_GATEWAY_ATTACH || 'reactive') : '',
        // Transporte: 'gateway' manda tudo pelo api.sankhya.com.br com Bearer. Vazio
        // = legado. Sempre definido, para não herdar o modo de outro cliente.
        SANKHYA_TRANSPORT: isGwTransport ? 'gateway' : '',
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
        databaseType: dbType,
        apiType: r.apiType,
        vpnNetwork: r.vpnNetwork || null,
    };

    return {
        key: `portal:${clientId}:${writeAllowed ? 'write' : 'read'}:${r.apiType === 'gateway' || r.apiType === 'legacy_token' ? r.apiType : 'legacy'}:${dbType || 'nodb'}`,
        // Acesso com que a sessão abriu; o check periódico derruba a sessão se a concessão cair.
        access: writeAllowed ? 'write' : 'read',
        name: `portal:${r.name}/${r.environment}`,
        profile,
        env,
        // Recursos opt-in liberados por empresa (base de conhecimento, memória).
        // Vem do cadastro do cliente (ResolveResult.features). null = nada liberado.
        // O gateway (http-server.js) lê isto como ctx.features para montar/gate
        // das ferramentas de ajuda (P1) e memória (P2). Default: tudo desligado.
        features: r.features ?? null,
        // Tabelas protegidas para esta credencial (ex.: token do WhatsApp). null = sem
        // restrição. O gateway recusa chamadas que as citem (core/table-guard.js).
        blockedTables: Array.isArray(r.blockedTables) && r.blockedTables.length ? r.blockedTables : null,
        // Canal WhatsApp: só estas ferramentas (core/channel-guard.js); null = regras normais.
        allowedTools: Array.isArray(r.allowedTools) ? r.allowedTools : null,
        // Canal WhatsApp: mascarar dados pessoais no resultado (core/lgpd-mask.js).
        maskPersonalData: r.maskPersonalData === true,
        // O que esta pessoa recebe na conversa neste cliente (core/permissao-dados.js).
        permissaoDados: lerPermissao(r.permissaoDados),
        // Canal WhatsApp: aplicar as permissões de tela do Sankhya deste CODUSU (core/perm-guard.js).
        erpPermissions: r.erpPermissions === true,
        erpCodUsu: Number.isInteger(r.erpCodUsu) ? r.erpCodUsu : null,
        // Glossário da empresa (core/glossario.js). Fora da env: não entra na impressão
        // da conexão, então editar o glossário não troca o processo filho.
        glossario: normalizeGlossario(r.glossario),
        // Nome, cor e logo para os relatórios (mge_relatorio_gerar). Também fora da env.
        marca: r.branding && typeof r.branding === 'object' ? { nome: String(r.branding.nome ?? ''), cor: r.branding.cor ?? null, logo: r.branding.logo ?? null } : null,
    };
}

// Resolve (token de agente, clientId) → agentAccess. Usado pelo ?profile e pelo
// roteamento multi-cliente (selecionar_cliente) na mesma identidade.
export async function resolveViaPortalClient(agentToken, clientId) {
    const r = await callResolve(agentToken, clientId);
    return buildAgentAccess(r, `${agentToken}\0${clientId}\0${r.access}`, clientId);
}

const callResolveOAuthClient = (oauthToken, clientId) =>
    callPortal('/internal/resolve-oauth', { oauthToken, clientId });

// Caminho OAuth com cliente fixo no token (consentimento de 1 cliente).
export async function resolveViaOAuth(oauthToken) {
    const r = await callResolveOAuth(oauthToken);
    return buildAgentAccess(r, `${oauthToken}\0${r.clientId}\0${r.access}`, r.clientId);
}

// Caminho OAuth com o cliente escolhido na sessão (selecionar_cliente). O portal
// valida: token fixo exige alvo igual; token amplo valida a concessão vigente.
export async function resolveViaOAuthClient(oauthToken, clientId) {
    const r = await callResolveOAuthClient(oauthToken, clientId);
    return buildAgentAccess(r, `${oauthToken}\0${clientId}\0${r.access}`, clientId);
}

// Lista os clientes que a identidade (token de agente OU OAuth) pode acessar,
// mais o modo (single/multi) e o cliente fixo (pinnedClientId). Filtrada por
// concessão no portal (anti-enumeração).
export async function myClientsVia({ agentToken, oauthToken }) {
    let res;
    try {
        res = await callPortalInternal('/internal/my-clients', { agentToken, oauthToken });
    } catch (e) {
        throw new Error(`Portal indisponível ao listar clientes: ${e.message}`);
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!res.ok) {
        const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
        throw new PortalError(`RESULTADO=BLOQUEADO; origem=portal; status=${res.status}; ${Array.isArray(msg) ? msg.join('; ') : msg}`, res.status);
    }
    if (!data || !Array.isArray(data.clients)) {
        throw new Error('Resposta do portal inválida em my-clients.');
    }
    return data; // { mode, pinnedClientId, clients }
}

/**
 * Confere se a credencial de uma sessão aberta ainda vale (revogada, expirada ou sessão
 * de login encerrada) e se a rede de origem precisa de confirmação do dono (F5).
 * @returns {{ verdict: 'ok'|'revoked'|'unknown', stepUp: object|null }} — 'unknown' =
 * portal fora do ar: não derruba a sessão por falha de rede; tenta de novo depois.
 */
export async function checkIdentity({ agentToken, oauthToken, clientIp, userAgent, clientId, access }) {
    let res;
    try {
        res = await callPortalInternal('/internal/check', { agentToken, oauthToken, clientIp: clientIp || undefined,
            userAgent: userAgent || undefined, clientId: clientId || undefined, access: access || undefined });
    } catch {
        return { verdict: 'unknown', stepUp: null };
    }
    const text = await res.text().catch(() => '');
    if (res.ok) {
        let data = null;
        try { data = JSON.parse(text); } catch { data = null; }
        return { verdict: 'ok', stepUp: data?.stepUp ?? null, permissaoDados: lerPermissao(data?.permissaoDados) };
    }
    if (res.status === 401 || res.status === 403) return { verdict: 'revoked', stepUp: null };
    return { verdict: 'unknown', stepUp: null };
}
