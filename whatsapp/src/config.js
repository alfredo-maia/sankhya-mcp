// Configuração por variável de ambiente (segredos em whatsapp/.env, fora do git).
// WA_LINKS: lista JSON de vínculos. Nesta fase (experimento) vem da configuração;
// na próxima, o portal passa a ser a fonte (vínculo feito pelo usuário na aba Conectar).
import { readFileSync } from 'node:fs';

const REQUIRED_LINK = ['instance', 'ownerNumber', 'token'];

export function parseLinks(raw) {
    if (!raw || !raw.trim()) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) throw new Error('WA_LINKS deve ser uma lista JSON.');
    const seen = new Set();
    return list.map((l, i) => {
        for (const k of REQUIRED_LINK) if (!l?.[k]) throw new Error(`WA_LINKS[${i}].${k} é obrigatório.`);
        if (!/^\d{10,15}$/.test(String(l.ownerNumber))) throw new Error(`WA_LINKS[${i}].ownerNumber deve ter só dígitos, com DDI (ex.: 5511912345678).`);
        if (!/^smcp_/.test(l.token)) throw new Error(`WA_LINKS[${i}].token deve ser um token de agente (smcp_…) só leitura.`);
        if (seen.has(l.instance)) throw new Error(`WA_LINKS tem a instância ${l.instance} repetida.`);
        seen.add(l.instance);
        return { ...l, ownerNumber: String(l.ownerNumber) };
    });
}

export function loadConfig(env = process.env) {
    const links = parseLinks(env.WA_LINKS_FILE ? readFileSync(env.WA_LINKS_FILE, 'utf8') : env.WA_LINKS);
    const cfg = {
        evolutionUrl: env.EVOLUTION_URL || 'http://evolution-api:8080',
        evolutionKey: env.EVOLUTION_API_KEY || '',
        mcpUrl: env.WA_MCP_URL || 'http://mcp:3107/mcp',
        model: env.WA_CLAUDE_MODEL || 'sonnet',
        maxPerDay: Number(env.WA_MAX_PER_DAY || 60),
        dataDir: env.WA_DATA_DIR || '/data',
        debug: env.WA_DEBUG === 'true',
        links,
    };
    if (!cfg.evolutionKey) throw new Error('EVOLUTION_API_KEY não definido.');
    if (!env.CLAUDE_CODE_OAUTH_TOKEN && !env.ANTHROPIC_API_KEY) throw new Error('Defina CLAUDE_CODE_OAUTH_TOKEN (assinatura, experimento) ou ANTHROPIC_API_KEY.');
    return cfg;
}
