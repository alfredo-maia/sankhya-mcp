// Configuração por variável de ambiente (segredos em whatsapp/.env, fora do git).
// Os vínculos vêm do portal (aba Conectar): o usuário informa o número e as empresas lá.

/** Valida os vínculos que o portal entrega; descarta (com motivo) os inválidos. */
export function validLinks(list, log = () => {}) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const l of list) {
        const why = !l?.instance || !/^snkia-[a-z0-9-]+$/.test(l.instance) ? 'instância inválida'
            : !/^\d{10,15}$/.test(String(l.ownerNumber ?? '')) ? 'número inválido'
                : !/^smcp_/.test(String(l.token ?? '')) ? 'token inválido'
                    : seen.has(l.instance) ? 'instância repetida' : null;
        if (why) { log('vinculo ignorado', { instance: l?.instance, motivo: why }); continue; }
        seen.add(l.instance);
        out.push({ ...l, ownerNumber: String(l.ownerNumber) });
    }
    return out;
}

export function loadConfig(env = process.env) {
    const cfg = {
        evolutionUrl: env.EVOLUTION_URL || 'http://evolution-api:8080',
        evolutionKey: env.EVOLUTION_API_KEY || '',
        mcpUrl: env.WA_MCP_URL || 'http://mcp:3107/mcp',
        portalUrl: (env.PORTAL_URL || 'http://portal-api:3400').replace(/\/$/, ''),
        internalKey: env.PORTAL_INTERNAL_KEY || '',
        port: Number(env.WA_PORT || 3500),
        syncMs: Number(env.WA_SYNC_MS || 30000),
        model: env.WA_CLAUDE_MODEL || 'sonnet',
        maxPerDay: Number(env.WA_MAX_PER_DAY || 60),
        dataDir: env.WA_DATA_DIR || '/data',
        debug: env.WA_DEBUG === 'true',
    };
    if (!cfg.evolutionKey) throw new Error('EVOLUTION_API_KEY não definido.');
    if (!cfg.internalKey || cfg.internalKey.length < 16) throw new Error('PORTAL_INTERNAL_KEY não definido (mesma chave do portal).');
    if (!env.CLAUDE_CODE_OAUTH_TOKEN && !env.ANTHROPIC_API_KEY) throw new Error('Defina CLAUDE_CODE_OAUTH_TOKEN (assinatura, experimento) ou ANTHROPIC_API_KEY.');
    return cfg;
}
