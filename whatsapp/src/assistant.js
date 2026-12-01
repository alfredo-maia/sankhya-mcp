// Um assistente por vínculo (número de WhatsApp + empresa(s) + token só leitura).
// Fila de uma pergunta por vez, conversa que continua por 30 min, limite diário.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { REPLY_MARK, classify, digitsOf } from './filter.js';
import { claudeArgs } from './claude.js';

export const SESSION_TTL_MS = 30 * 60 * 1000;
export const MAX_REPLY_CHARS = 4000;
// Trava contra loop (ex.: outro robô respondendo no mesmo chat "Você"): 5 perguntas em 60 s
// pausam o assistente por 10 min, com um único aviso.
export const BURST_MAX = 5;
export const BURST_WINDOW_MS = 60 * 1000;
export const BURST_PAUSE_MS = 10 * 60 * 1000;

export function mcpConfigFor(link, mcpUrl) {
    const url = link.clientId ? `${mcpUrl}?profile=${encodeURIComponent(link.clientId)}` : mcpUrl;
    return { mcpServers: { sankhya: { type: 'http', url, headers: { Authorization: `Bearer ${link.token}` } } } };
}

/**
 * deps: { evolution, runClaude, log, dataDir, mcpUrl, model, maxPerDay (padrão; link.maxPerDay vence), now, onAnswered }
 */
export function createAssistant(link, deps) {
    const { evolution, runClaude, log, dataDir, mcpUrl, model = 'sonnet', now = () => Date.now(), onAnswered = () => {} } = deps;
    const maxPerDay = link.maxPerDay ?? deps.maxPerDay ?? 60;
    const dir = path.join(dataDir, link.instance);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const mcpConfigPath = path.join(dir, 'mcp.json');
    writeFileSync(mcpConfigPath, JSON.stringify(mcpConfigFor(link, mcpUrl)), { mode: 0o600 });
    const statePath = path.join(dir, 'state.json');
    let state = { sessionId: null, lastAt: 0, day: '', count: 0 };
    try { state = { ...state, ...JSON.parse(readFileSync(statePath, 'utf8')) }; } catch { /* primeiro uso */ }
    const save = () => writeFileSync(statePath, JSON.stringify(state), { mode: 0o600 });
    const sentIds = new Set();
    const tag = { instance: link.instance };
    // responde no número exatamente como o WhatsApp registrou o dono (pode não ter o 9)
    const replyTo = () => (link.ownerJid ? digitsOf(link.ownerJid) : link.ownerNumber);

    async function reply(text) {
        const body = `${REPLY_MARK} ${String(text).trim()}`.slice(0, MAX_REPLY_CHARS);
        const out = await evolution.sendText(link.instance, replyTo(), body);
        const id = out?.key?.id;
        if (id) { sentIds.add(id); if (sentIds.size > 500) sentIds.delete(sentIds.values().next().value); }
    }

    async function answer(text) {
        const today = new Date(now()).toISOString().slice(0, 10);
        if (state.day !== today) { state.day = today; state.count = 0; }
        if (/^\/(novo|reset)\b/i.test(text)) { state.sessionId = null; save(); return reply('Conversa reiniciada.'); }
        if (state.count >= maxPerDay) return reply(`Limite de ${maxPerDay} perguntas por dia atingido. Volte amanhã.`);
        state.count++; save();
        const resumeId = state.sessionId && now() - state.lastAt < SESSION_TTL_MS ? state.sessionId : null;
        evolution.presence(link.instance, replyTo()).catch(() => {});
        const t0 = now();
        try {
            const r = await runClaude(claudeArgs({ prompt: text, link, mcpConfigPath, model, resumeId }), { cwd: dir });
            state.sessionId = r.session_id || state.sessionId; state.lastAt = now(); save();
            log('resposta', { ...tag, ms: now() - t0, turnos: r.num_turns, retomou: !!resumeId, erro: !!r.is_error });
            await reply(r.result || 'Não consegui responder agora.');
            Promise.resolve(onAnswered(link)).catch(() => {});
        } catch (e) {
            log('falha', { ...tag, erro: e.message });
            await reply('Não consegui consultar agora. Tente de novo em instantes.');
        }
    }

    let recent = []; let pausedUntil = 0;
    /** true = deve ignorar (pausado ou acabou de pausar). */
    function burst() {
        const t = now();
        if (t < pausedUntil) return true;
        recent = recent.filter((x) => t - x < BURST_WINDOW_MS);
        recent.push(t);
        if (recent.length > BURST_MAX) {
            pausedUntil = t + BURST_PAUSE_MS; recent = [];
            log('pausado por rajada', tag);
            reply('Pausei por 10 minutos: chegaram muitas mensagens seguidas. Se houver outro robô respondendo neste chat, desligue-o.').catch(() => {});
            return true;
        }
        return false;
    }

    let queue = Promise.resolve();
    /** Recebe um evento do Evolution; devolve a promessa da resposta (para testes). */
    function onEvent(body) {
        if (body?.event === 'connection.update') {
            log('conexao', { ...tag, state: body.data?.state });
            if (body.data?.state === 'open') learnOwner();
            return queue;
        }
        const r = classify(body, link, sentIds);
        if (!r) return queue;
        if (r.skip) { if (deps.debug) log('ignorada', { ...tag, motivo: r.skip }); return queue; }
        if (burst()) return queue;
        log('pergunta', { ...tag, chars: r.text.length });
        queue = queue.then(() => answer(r.text)).catch((e) => log('falha-fila', { ...tag, erro: e.message }));
        return queue;
    }

    /** Chamado ao conectar: guarda o JID real do dono (com ou sem o 9). */
    function setOwnerJid(jid) { if (jid) link.ownerJid = jid; }
    function learnOwner() {
        if (!deps.ownerJid) return;
        deps.ownerJid(link.instance).then((jid) => { if (jid) { setOwnerJid(jid); log('dono identificado', tag); } }).catch(() => {});
    }
    learnOwner(); // instância já conectada (reinício do serviço)

    return { onEvent, setOwnerJid, sentIds, get state() { return state; } };
}
