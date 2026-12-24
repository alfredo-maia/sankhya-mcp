// Um assistente por vínculo (número de WhatsApp + empresa(s) + token só leitura).
// Fila de uma pergunta por vez, conversa que continua por 30 min, limite diário.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { mensagens } from './formato.js';
import { MENU_VENCIDO, enviarComMenu, extrairOpcoes, limparMenu, montarMenu, resolverEscolha } from './opcoes.js';
import { REPLY_MARK, classify, digitsOf, loginText } from './filter.js';
import { claudeArgs, replyTextOf, errorKindOf } from './claude.js';
import { DEFAULT_AGY_MODEL, criarFallbackState, executarComFallback } from './antigravity.js';
import { ehEsquecer, esquecerMemoria, aplicarOperacoes, extrairMarcas, lerMemoria, registrarTurno } from './memoria.js';

export const SESSION_TTL_MS = 30 * 60 * 1000;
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
 * deps: { evolution, runClaude, log, dataDir, mcpUrl, model, maxPerDay (padrão; link.maxPerDay vence), now, onAnswered,
 *         sender({instance, phone, switchCompany}) — o portal confirma, a cada pergunta, que o dono entrou com o
 *         usuário do Sankhya e que o login está no prazo; senão devolve o link de login }
 */
export function createAssistant(link, deps) {
    const { evolution, runClaude, runFallback = null, canRunFallback, antigravityModel = DEFAULT_AGY_MODEL,
        log, dataDir, mcpUrl, model = 'sonnet', now = () => Date.now(), onAnswered = () => {} } = deps;
    if (typeof deps.sender !== 'function') throw new Error('vínculo sem consulta ao portal (sender)');
    const fallbackState = deps.fallbackState ?? (runFallback ? criarFallbackState({ claudeCooldownMs: deps.claudeCooldownMs, now }) : null);
    const maxPerDay = link.maxPerDay ?? deps.maxPerDay ?? 60;
    const dir = path.join(dataDir, link.instance);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const mcpConfigPath = path.join(dir, 'mcp.json');
    writeFileSync(mcpConfigPath, JSON.stringify(mcpConfigFor(link, mcpUrl)), { mode: 0o600 });
    const statePath = path.join(dir, 'state.json');
    let state = { sessionId: null, fallbackSessionId: null, lastAt: 0, day: '', count: 0 };
    try { state = { ...state, ...JSON.parse(readFileSync(statePath, 'utf8')) }; } catch { /* primeiro uso */ }
    const save = () => writeFileSync(statePath, JSON.stringify(state), { mode: 0o600 });
    const sentIds = new Set();
    const tag = { instance: link.instance };
    // responde no número exatamente como o WhatsApp registrou o dono (pode não ter o 9)
    const replyTo = () => (link.ownerJid ? digitsOf(link.ownerJid) : link.ownerNumber);

    async function reply(text) {
        for (const body of mensagens(text, REPLY_MARK)) {
            const out = await evolution.sendText(link.instance, replyTo(), body);
            const id = out?.key?.id;
            if (id) { sentIds.add(id); if (sentIds.size > 500) sentIds.delete(sentIds.values().next().value); }
        }
    }

    let lastLink = null; let lastLinkAt = 0;
    async function sendLogin(g, force = false) {
        if (!force && lastLink === g.url && now() - lastLinkAt < 2 * 60 * 1000) return;
        lastLink = g.url; lastLinkAt = now();
        log('link de login enviado', tag);
        await reply(loginText(g));
    }

    /** Pergunta ao portal se o dono pode ser atendido agora (login do Sankhya no prazo). Devolve a resposta dele ou null. */
    async function admitted(text) {
        const switchCompany = /^\/empresa\b/i.test(text);
        let g;
        try { g = await deps.sender({ instance: link.instance, phone: link.ownerNumber, switchCompany }); } catch (e) {
            log('portal indisponivel', { ...tag, erro: e.message });
            await reply('Não consegui consultar agora. Tente de novo em instantes.');
            return null;
        }
        if (!g || g.state === 'ignore') { log('ignorada', { ...tag, motivo: g?.reason ?? 'sem-resposta' }); return null; }
        if (g.state === 'login') { await sendLogin(g, switchCompany); return null; }
        return g.state === 'ok' && !switchCompany ? g : null;
    }

    async function answer(text) {
        const g = await admitted(text);
        if (!g) return;
        const quem = { instance: link.instance, phone: link.ownerNumber };
        const today = new Date(now()).toISOString().slice(0, 10);
        if (state.day !== today) { state.day = today; state.count = 0; }
        if (/^\/(novo|reset)\b/i.test(text)) { state.sessionId = null; state.fallbackSessionId = null; limparMenu(state); save(); return reply('Conversa reiniciada.'); }
        if (ehEsquecer(text)) return reply(await esquecerMemoria(deps, quem, g, log, tag));
        const dentroDaSessao = now() - state.lastAt < SESSION_TTL_MS;
        if (!dentroDaSessao) limparMenu(state);
        const escolha = resolverEscolha(state, { text, dentroDaSessao });
        const prompt = escolha?.prompt ?? text;
        if (state.count >= maxPerDay) return reply(`Limite de ${maxPerDay} perguntas por dia atingido. Volte amanhã.`);
        state.count++; save();
        const primaryResumeId = state.sessionId && dentroDaSessao ? state.sessionId : null;
        const fallbackResumeId = state.fallbackSessionId && dentroDaSessao ? state.fallbackSessionId : null;
        const memoria = await lerMemoria(deps, quem, g, log, tag);
        evolution.presence(link.instance, replyTo()).catch(() => {});
        const t0 = now();
        try {
            const baseParams = { prompt, link, mcpConfigPath, now: new Date(now()), tz: deps.tz, memoria, glossario: g.glossario ?? null, historico: g.memoria === true, graficos: g.graficos === true };
            const { res: r, provider, retomou, jaLogouErro } = await executarComFallback({
                runPrimary: runClaude ? (resumeId) => runClaude(claudeArgs({ ...baseParams, model, resumeId }), { cwd: dir }) : null,
                runFallback: runFallback ? (resumeId) => runFallback({ ...baseParams, model: antigravityModel, resumeId }, { cwd: dir }) : null,
                canRunFallback,
                primaryResumeId,
                fallbackResumeId,
                fallbackState,
                log,
                tag,
            });
            if (provider === 'antigravity') {
                if (!r.is_error) state.fallbackSessionId = r.session_id || state.fallbackSessionId;
            } else {
                state.sessionId = r.session_id || state.sessionId;
            }
            state.lastAt = now();
            const { limpo: semMarcas, operacoes } = extrairMarcas(replyTextOf(r));
            const { limpo: texto, modelo } = extrairOpcoes(semMarcas);
            const menu = r.is_error ? null : montarMenu(state, { modelo, ferramentas: r.ferramentas, texto, graficos: g.graficos === true, escolha });
            save();
            log('resposta', { ...tag, ms: now() - t0, turnos: r.num_turns, retomou, erro: !!r.is_error, provedor: provider });
            if (r.is_error && !jaLogouErro) log('erro do claude', { ...tag, motivo: errorKindOf(r) });
            // no chat consigo mesmo as opções são sempre em texto
            await enviarComMenu({ menu, texto, enviarTexto: reply, enviar: (t) => (deps.anexos && !r.is_error ? deps.anexos.responder(link.instance, replyTo(), t, reply) : reply(t)) });
            if (memoria !== null && !r.is_error) await aplicarOperacoes(deps, quem, operacoes, log, tag);
            // histórico de conversas: depois da resposta enviada, sem esperar o portal
            if (!r.is_error) registrarTurno(deps, quem, g, prompt, texto, log, tag);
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
