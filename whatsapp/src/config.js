// Configuração por variável de ambiente (segredos em whatsapp/.env, fora do git).
// Os vínculos vêm do portal (aba Conectar): o usuário informa o número e as empresas lá.
import { antigravityAvailable, DEFAULT_AGY_MODEL, DEFAULT_CLAUDE_COOLDOWN_MS } from './antigravity.js';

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

/** Valida os números de empresa que o portal entrega (instância snkia-n-<telefone>). */
export function validNumbers(list, log = () => {}) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const n of list) {
        const why = !/^snkia-n-\d{10,15}$/.test(String(n?.instance ?? '')) ? 'instância inválida'
            : !/^\d{10,15}$/.test(String(n?.phone ?? '')) ? 'número inválido'
                : !Array.isArray(n?.empresas) || n.empresas.length === 0 ? 'sem empresa'
                    : seen.has(n.instance) ? 'instância repetida' : null;
        if (why) { log('numero ignorado', { instance: n?.instance, motivo: why }); continue; }
        seen.add(n.instance);
        out.push({ instance: n.instance, phone: String(n.phone), empresas: n.empresas, kind: 'company' });
    }
    return out;
}

export function loadConfig(env = process.env) {
    const cfg = {
        evolutionUrl: env.EVOLUTION_URL || 'http://evolution:8080',
        evolutionKey: env.EVOLUTION_API_KEY || '',
        mcpUrl: env.WA_MCP_URL || 'http://mcp:3107/mcp',
        portalUrl: (env.PORTAL_URL || 'http://portal-api:3400').replace(/\/$/, ''),
        internalKey: env.PORTAL_INTERNAL_KEY || '',
        port: Number(env.WA_PORT || 3500),
        syncMs: Number(env.WA_SYNC_MS || 30000),
        model: env.WA_CLAUDE_MODEL || 'sonnet',
        hasClaude: Boolean(env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_API_KEY),
        antigravityFallback: env.WA_ANTIGRAVITY_FALLBACK !== 'false',
        antigravityModel: env.WA_ANTIGRAVITY_MODEL || DEFAULT_AGY_MODEL,
        hasAntigravity: antigravityAvailable(env),
        claudeCooldownMs: env.WA_CLAUDE_COOLDOWN_MS != null && env.WA_CLAUDE_COOLDOWN_MS !== ''
            ? Number(env.WA_CLAUDE_COOLDOWN_MS)
            : DEFAULT_CLAUDE_COOLDOWN_MS,
        maxPerDay: Number(env.WA_MAX_PER_DAY || 60),
        dataDir: env.WA_DATA_DIR || '/data',
        debug: env.WA_DEBUG === 'true',
        tz: env.WA_TZ || 'America/Sao_Paulo',
        // áudio e vídeo: transcrição local (whisper.cpp); sem binário/modelo, o assistente avisa que só lê texto
        whisperBin: env.WA_WHISPER_BIN || '',
        whisperModel: env.WA_WHISPER_MODEL || '',
        // opções no fim da resposta: 'enquete' (toque; o número digitado também vale) ou 'texto'
        opcoes: env.WA_OPCOES === 'texto' ? 'texto' : 'enquete',
        // conversa: espera para juntar mensagens seguidas e tempo até o aviso de andamento (0 desliga)
        agruparMs: Number(env.WA_AGRUPAR_MS || 1200),
        avisoMs: Number(env.WA_AVISO_MS || 12000),
        // memória que aprende: de quanto em quanto tempo procura conversa encerrada (0 desliga)
        revisarMs: Number(env.WA_REVISAR_MS ?? 60000),
        // relatórios agendados e alertas: de quanto em quanto tempo olha o relógio (0 desliga)
        agendaMs: Number(env.WA_AGENDA_MS ?? 30000),
        // resposta em áudio (Piper, no servidor); sem o modelo, fica indisponível
        vozModelo: env.WA_VOZ_MODELO || '',
        vozPython: env.WA_VOZ_PYTHON || 'python3',
        midiaThreads: Number(env.WA_MIDIA_THREADS || 3),
    };
    if (!cfg.evolutionKey) throw new Error('EVOLUTION_API_KEY não definido.');
    if (!cfg.internalKey || cfg.internalKey.length < 16) throw new Error('PORTAL_INTERNAL_KEY não definido (mesma chave do portal).');
    if (!cfg.hasClaude && !(cfg.antigravityFallback && cfg.hasAntigravity)) {
        throw new Error('Defina CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY, GEMINI_API_KEY ou faça login no Antigravity (agy login --no-browser).');
    }
    return cfg;
}
