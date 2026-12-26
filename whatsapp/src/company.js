// Número da empresa (spec 0002): um chip que atende os usuários de uma ou mais empresas.
// Cada mensagem recebida passa pelo portal (/internal/whatsapp/sender), que decide:
//  - ignore: não é ninguém que possa usar → silêncio (só log, sem o texto);
//  - login:  ainda não entrou ou o login venceu → responde com o link de login;
//  - ok:     responde como a pessoa, com o token só leitura da sessão dela.
// Conversa, limite diário, fila e trava de rajada são POR PESSOA; nada vaza de uma para outra.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { REPLY_MARK, canonNumber, classifyIncoming, loginText, maskPhone } from './filter.js';
import { DEFAULT_TZ, claudeArgs, entradaDoClaude, replyTextOf, errorKindOf } from './claude.js';
import { DEFAULT_AGY_MODEL, criarFallbackState, executarComFallback } from './antigravity.js';
import { recusaDaMidia, perguntaDaMidia, ecoDaFala } from './midia.js';
import { ehEsquecer, esquecerMemoria, aplicarOperacoes, extrairMarcas, lerMemoria, registrarTurno } from './memoria.js';
import { comandoAgenda, confirmarAgenda, extrairAgenda, menuDeConfirmacao, promptDaAgenda, respostaDoAlerta, resumoDaProposta, descreverQuando, vencidas } from './agenda.js';
import { aprenderCaminhos, lerCaderno } from './caderno.js';
import { anotarParaRevisar, revisar, situacaoDaRevisao } from './revisao.js';
import { historicoDoDocumento } from './documento.js';
import { ArquivoIlegivel } from './planilha.js';
import { mensagens } from './formato.js';
import { dicaDeFormatos, enviarComMenu, extrairOpcoes, limparMenu, montarMenu, repetiuRelatorio, resolverEscolha } from './opcoes.js';
import { comCitacao, comCorrecao, criarLotes, ehComandoParar, ehCorrecao, ehParar, iniciarAndamento } from './ritmo.js';
import { comandoVoz, extrairVoz } from './voz.js';
import { mcpConfigFor, SESSION_TTL_MS, BURST_MAX, BURST_WINDOW_MS, BURST_PAUSE_MS } from './assistant.js';

/** Quanto tempo a resposta do portal vale no cache (ignore/ok). Login nunca é guardado. */
export const GATE_CACHE_MS = 30 * 1000;
/** O mesmo link não é reenviado à mesma pessoa antes disso (ela pode estar abrindo). */
export const LINK_RESEND_MS = 2 * 60 * 1000;
export const MAX_PROMPT_CHARS = 2000;
/** Pergunta vinda de áudio ou vídeo (até 2 min de fala transcrita). */
export const MAX_PROMPT_MIDIA_CHARS = 4000;
/** Pergunta com arquivo: o texto já vem cortado por documento.js; aqui é só defesa. */
export const MAX_PROMPT_ARQUIVO_CHARS = 30000;
export const SEM_MIDIA_MSG = 'Ainda não consigo ouvir áudio nem ver vídeo, imagem ou figurinha por aqui. Mande sua pergunta por texto.';
const NOME_MIDIA = { audio: 'ouvir o áudio', video: 'abrir o vídeo', imagem: 'abrir a imagem', figurinha: 'abrir a figurinha', documento: 'abrir o arquivo' };

/**
 * number: { instance, phone, empresas }
 * deps: { evolution, runClaude, log, dataDir, mcpUrl, model, maxPerDay, sender({instance, phone, switchCompany}),
 *         now, onAnswered, maxConcurrent, debug, midia? (criarProcessadorDeMidia) }
 */
/** Medidas da resposta para o log (nunca o texto): é por elas que se confere se a conversa está fluida. */
export const medidas = (t) => ({ chars: t.length, terminaPerguntando: /\?[\s_*]*$/.test(t), codigo: /\b(?:TIPMOV|STATUSNOTA|STATUSNFE|NUNOTA|DTNEG|DTFATUR|COD(?:EMP|PARC|VEND|PROD|TIPOPER)|VLRNOTA)\b/.test(t) });

export function createCompanyAssistant(number, deps) {
    const { evolution, runClaude, runFallback = null, canRunFallback, antigravityModel = DEFAULT_AGY_MODEL,
        log, dataDir, mcpUrl, model = 'sonnet', now = () => Date.now(), onAnswered = () => {} } = deps;
    if (typeof deps.sender !== 'function') throw new Error('número da empresa sem consulta ao portal (sender)');
    const fallbackState = deps.fallbackState ?? (runFallback ? criarFallbackState({ claudeCooldownMs: deps.claudeCooldownMs, now }) : null);
    const tz = deps.tz ?? DEFAULT_TZ;
    const comAgenda = deps.agendaMs > 0;
    const maxConcurrent = deps.maxConcurrent ?? 3;
    const base = path.join(dataDir, number.instance);
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const tag = { instance: number.instance };
    const sentIds = new Set();
    const people = new Map(); // só quem pode usar (pasta e estado em disco)
    const queues = new Map(); // fila por telefone (inclui quem será ignorado; nada em disco)
    const cache = new Map();
    const lotes = criarLotes({ esperaMs: deps.agruparMs ?? 0, entregar: (r) => enfileirar(canonNumber(r.phone), r) });

    // poucas execuções do Claude ao mesmo tempo no mesmo chip
    let running = 0; const waiting = [];
    async function slot(fn) {
        while (running >= maxConcurrent) await new Promise((r) => waiting.push(r));
        running++;
        try { return await fn(); } finally { running--; waiting.shift()?.(); }
    }

    function person(canon) {
        let p = people.get(canon);
        if (p) return p;
        const dir = path.join(base, canon);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const statePath = path.join(dir, 'state.json');
        let state = { sessionId: null, fallbackSessionId: null, lastAt: 0, day: '', count: 0 };
        try { state = { ...state, ...JSON.parse(readFileSync(statePath, 'utf8')) }; } catch { /* primeiro uso */ }
        p = { canon, dir, statePath, state, recent: [], pausedUntil: 0, lastLink: null, lastLinkAt: 0, token: null, ativo: null, revisao: null };
        people.set(canon, p);
        return p;
    }
    const save = (p) => writeFileSync(p.statePath, JSON.stringify(p.state), { mode: 0o600 });

    async function reply(to, text) {
        for (const body of mensagens(text, REPLY_MARK)) {
            const out = await evolution.sendText(number.instance, to, body);
            const id = out?.key?.id;
            if (id) { sentIds.add(id); if (sentIds.size > 1000) sentIds.delete(sentIds.values().next().value); }
        }
    }

    async function gate(phone, canon, switchCompany = false) {
        const c = cache.get(canon);
        if (!switchCompany && c && now() - c.at < GATE_CACHE_MS) return c.gate;
        const g = await deps.sender({ instance: number.instance, phone, switchCompany });
        if (g?.state === 'ok' || g?.state === 'ignore') cache.set(canon, { at: now(), gate: g });
        else cache.delete(canon);
        return g;
    }

    /** true = ignorar (pausado ou acabou de pausar). Só chamada para quem pode usar. */
    function burst(p, to) {
        const t = now();
        if (t < p.pausedUntil) return true;
        p.recent = p.recent.filter((x) => t - x < BURST_WINDOW_MS);
        p.recent.push(t);
        if (p.recent.length > BURST_MAX) {
            p.pausedUntil = t + BURST_PAUSE_MS; p.recent = [];
            log('pausado por rajada', { ...tag, fone: maskPhone(to) });
            reply(to, 'Pausei por 10 minutos: chegaram muitas mensagens seguidas.').catch(() => {});
            return true;
        }
        return false;
    }

    async function sendLogin(p, to, g, force = false) {
        if (!force && p.lastLink === g.url && now() - p.lastLinkAt < LINK_RESEND_MS) return;
        p.lastLink = g.url; p.lastLinkAt = now();
        log('link de login enviado', { ...tag, fone: maskPhone(to) });
        await reply(to, loginText(g));
    }

    async function handle(r) {
        const canon = canonNumber(r.phone);
        let g;
        try { g = await gate(r.phone, canon); } catch (e) { log('portal indisponivel', { ...tag, erro: e.message }); return; }
        if (!g || g.state === 'ignore') { log('ignorada', { ...tag, fone: maskPhone(r.phone), motivo: g?.reason ?? 'sem-resposta' }); return; }
        const p = person(canon);
        if (r.agenda) return rodarAgendado(p, r, g);
        if (burst(p, r.phone)) return;
        // voltou a escrever: a revisão da conversa anterior para antes de qualquer outra coisa
        if (p.revisao) { p.revisao.ctl.abort(); await p.revisao.fim; }

        if (/^\/empresa\b/i.test(r.text)) {
            let g2;
            try { g2 = await gate(r.phone, canon, true); } catch { return reply(r.phone, 'Não consegui agora. Tente de novo em instantes.'); }
            cache.delete(canon);
            if (g2?.state === 'login') return sendLogin(p, r.phone, g2, true);
            return;
        }
        if (g.state === 'login') return sendLogin(p, r.phone, g);
        if (g.state !== 'ok') return;
        // o atendimento em curso, para "/parar" e correções (onEvent) alcançarem
        const ativo = { ctl: new AbortController(), prompt: r.text, enviando: false, andamento: null };
        p.ativo = ativo;
        try { return await answer(p, r, g, ativo); } finally { ativo.andamento?.fim(); p.ativo = null; }
    }

    /** Config do MCP com o token da sessão; token novo (outro login ou empresa) = conversa nova. */
    function sessaoDoMcp(p, g) {
        const arq = path.join(p.dir, 'mcp.json');
        if (p.token !== g.token) {
            writeFileSync(arq, JSON.stringify(mcpConfigFor({ clientId: g.clientId, token: g.token }, mcpUrl)), { mode: 0o600 });
            if (p.token) { p.state.sessionId = null; p.state.fallbackSessionId = null; }
            p.token = g.token;
        }
        return arq;
    }

    /** Hora marcada: consulta como a pessoa e envia. Conversa em andamento não é tocada. */
    async function rodarAgendado(p, r, g) {
        const a = r.agenda; const { state } = p; const atag = { ...tag, fone: maskPhone(r.phone), alerta: a.alerta };
        const atual = (state.agenda ?? []).find((x) => x.id === a.id);
        if (!atual && !a.quando.data) return; // cancelada enquanto esperava
        if (g.state === 'login') {
            log('agendamento sem login', atag);
            if (atual?.avisouLogin) return; // um aviso basta até ela entrar de novo
            if (atual) { atual.avisouLogin = true; save(p); }
            await reply(r.phone, `Não enviei o que estava agendado ("${a.pedido}"): o seu acesso ao Sankhya venceu.`);
            return sendLogin(p, r.phone, g, true);
        }
        if (g.state !== 'ok') return;
        if (g.clientId !== a.clientId) { log('agendamento de outra empresa', atag); return; }
        if (atual) delete atual.avisouLogin;
        if (p.token && p.token !== g.token) limparMenu(state);
        const mcpConfigPath = sessaoDoMcp(p, g); const quem = { instance: number.instance, phone: r.phone }; const t0 = now(); const prompt = promptDaAgenda(a);
        const falhou = () => reply(r.phone, `Não consegui consultar agora o que estava agendado: ${a.pedido}`);
        try {
            const [memoria, caderno] = await Promise.all([lerMemoria(deps, quem, g, log, atag), lerCaderno(deps, quem, g, log, atag)]);
            const base_ = { prompt, link: { empresa: g.empresa, ownerName: g.ownerName }, mcpConfigPath, now: new Date(now()), tz: deps.tz, memoria, glossario: g.glossario ?? null, historico: false, graficos: g.graficos === true, voz: !!deps.voz, caderno };
            const { res, provider } = await slot(() => executarComFallback({
                runPrimary: runClaude ? () => runClaude(claudeArgs({ ...base_, model }), { cwd: p.dir }) : null,
                runFallback: runFallback ? () => runFallback({ ...base_, model: antigravityModel }, { cwd: p.dir }) : null,
                canRunFallback, fallbackState, log, tag }));
            const bruto = replyTextOf(res); const situacao = res.is_error ? 'falhou' : a.alerta ? respostaDoAlerta(bruto) : 'avisar';
            log('agendamento rodou', { ...atag, ms: now() - t0, situacao, provedor: provider });
            if (situacao === 'nada') return;
            if (situacao === 'falhou') return await falhou();
            const { limpo: semVoz, pediu } = extrairVoz(bruto);
            const { limpo } = extrairOpcoes(extrairAgenda(extrairMarcas(semVoz).limpo, { agora: now(), tz }).limpo);
            // sem conversa em andamento, a pessoa pode responder a este relatório ("e por vendedor?")
            let menu = null;
            if (now() - state.lastAt >= SESSION_TTL_MS) {
                limparMenu(state); state.sessionId = provider === 'antigravity' ? null : res.session_id ?? null; state.fallbackSessionId = provider === 'antigravity' ? res.session_id ?? null : null; state.lastAt = now();
                menu = montarMenu(state, { modelo: null, ferramentas: res.ferramentas });
            }
            if (a.alerta && !a.repetir) state.agenda = (state.agenda ?? []).filter((x) => x.id !== a.id);
            save(p);
            const texto = `_${a.alerta ? `Alerta${a.repetir ? '' : ' (encerrado depois deste aviso)'}` : 'Agendado'}: ${descreverQuando(a.quando)}_\n\n${limpo}`; const enviarTexto = (t) => reply(r.phone, t);
            await enviarComMenu({ menu, texto, enviarTexto, log: (m, x) => log(m, { ...tag, ...x }), enviar: (t) => (deps.anexos ? deps.anexos.responder(number.instance, r.phone, t, enviarTexto) : enviarTexto(t)),
                enviarEnquete: deps.opcoes === 'enquete' ? (e) => evolution.sendPoll(number.instance, r.phone, e) : null });
            if (deps.voz && (state.voz || pediu)) await deps.voz.falar(number.instance, r.phone, limpo);
            if (menu?.enquete) save(p);
            registrarTurno(deps, quem, g, `[Agendado] ${a.pedido}`, limpo, log, atag);
        } catch (e) { log('agendamento falhou', { ...atag, erro: String(e?.message ?? e).slice(0, 120) }); await falhou(); }
    }

    /** Procura o que venceu e põe na fila de cada pessoa. */
    async function verificarAgendas() {
        const filas = [];
        for (const p of people.values()) {
            if (!p.state.agenda?.some((a) => a.proxima <= now())) continue;
            const lista = vencidas(p.state, now(), tz); save(p);
            for (const agenda of lista) filas.push(enfileirar(p.canon, { phone: agenda.phone, text: '', agenda }));
        }
        await Promise.all(filas);
    }

    async function answer(p, r, g, ativo) {
        const { state } = p;
        const today = new Date(now()).toISOString().slice(0, 10);
        if (state.day !== today) { state.day = today; state.count = 0; }
        if (/^\/(novo|reset)\b/i.test(r.text)) { state.sessionId = null; state.fallbackSessionId = null; limparMenu(state); if (state.revisar) state.revisar.encerrada = true; save(p); return reply(r.phone, 'Conversa reiniciada.'); }
        if (ehComandoParar(r.text)) return reply(r.phone, 'Não há consulta em andamento.');
        // memória: o portal identifica a pessoa e a empresa pela sessão; aqui só vão instância e telefone
        const quem = { instance: number.instance, phone: r.phone };
        const mtag = { ...tag, fone: maskPhone(r.phone) };
        if (ehEsquecer(r.text)) {
            // conversa nova também: senão a revisão aprenderia de novo o que ela mandou apagar
            state.sessionId = null; state.fallbackSessionId = null; state.revisar = null; state.relatorios = []; limparMenu(state); save(p);
            return reply(r.phone, await esquecerMemoria(deps, quem, g, log, mtag));
        }
        if (comAgenda) { const t = comandoAgenda(state, r.text, tz); if (t) { save(p); return reply(r.phone, t); } }
        { const t = comandoVoz(state, r.text, !!deps.voz); if (t) { save(p); return reply(r.phone, t); } }
        if (r.midia) {
            const recusa = recusaDaMidia(r.midia) ?? (deps.midia ? null : SEM_MIDIA_MSG);
            if (recusa) { log('midia recusada', { ...mtag, tipo: r.midia.nome ?? r.midia.tipo, segundos: r.midia.segundos ?? null }); return reply(r.phone, recusa); }
        }
        if (p.token && p.token !== g.token) limparMenu(state); // outra sessão ou empresa: o menu era da anterior
        const dentroDaSessao = now() - state.lastAt < SESSION_TTL_MS;
        if (!dentroDaSessao) limparMenu(state);
        const escolha = r.midia ? null : resolverEscolha(state, { text: r.text, dentroDaSessao,
            voto: r.voto ? { ...r.voto, criadores: [...r.voto.criadores, `${number.phone}@s.whatsapp.net`] } : null });
        if (escolha?.ignorar) return undefined;
        if (escolha?.aviso) { save(p); log('opcao nao usada', { ...mtag, motivo: escolha.ilegivel ? 'voto-ilegivel' : 'vencida' }); return reply(r.phone, escolha.aviso); }
        if (escolha?.acao) { const t = confirmarAgenda(state, escolha.acao, { agora: now(), tz, clientId: g.clientId }); save(p); log('agendamento', { ...mtag, acao: escolha.acao, total: state.agenda?.length ?? 0 }); return reply(r.phone, t); }
        const max = g.maxPerDay ?? deps.maxPerDay ?? 60;
        if (state.count >= max) return reply(r.phone, `Limite de ${max} perguntas por dia atingido. Volte amanhã.`);
        state.count++; save(p);
        // áudio, vídeo, imagem: transcrição e imagem preparadas aqui, no servidor
        const digitando = () => evolution.presence(number.instance, r.phone, 5000);
        ativo.andamento = iniciarAndamento({ digitando, avisoMs: deps.avisoMs ?? 0, avisar: (t) => { log('aviso de andamento', mtag); return reply(r.phone, t); } });
        let prompt = (escolha?.prompt ?? r.text).slice(0, MAX_PROMPT_CHARS); let imagens = []; let eco = '';
        if (r.midia) {
            const t1 = now();
            let m;
            try { m = await deps.midia.processar(number.instance, r.data, r.midia); } catch (e) {
                log('midia falhou', { ...mtag, tipo: r.midia.tipo, erro: e.message });
                if (e instanceof ArquivoIlegivel) return reply(r.phone, e.message);
                return reply(r.phone, `Não consegui ${NOME_MIDIA[r.midia.tipo]}. Tente de novo ou mande sua pergunta por texto.`);
            }
            log('midia', { ...mtag, tipo: r.midia.tipo, segundos: r.midia.segundos ?? null, ms: now() - t1, falaChars: m.fala == null ? null : m.fala.length, imagens: m.imagens.length, ...(r.midia.formato ? { formato: r.midia.formato, chars: m.conteudo?.length ?? 0 } : {}) });
            if (m.fala === '' && !r.midia.legenda && !m.imagens.length) return reply(r.phone, 'Não ouvi fala nesse áudio. Pode repetir ou mandar por texto?');
            prompt = perguntaDaMidia(r.midia, m).slice(0, r.midia.formato ? MAX_PROMPT_ARQUIVO_CHARS : MAX_PROMPT_MIDIA_CHARS); imagens = m.imagens; eco = ecoDaFala(m.fala);
        }
        if (!escolha) prompt = comCitacao(prompt, r.citacao);
        ativo.prompt = prompt; // antes da correção: correções seguidas não se acumulam
        prompt = comCorrecao(prompt, r.anterior?.slice(0, MAX_PROMPT_ARQUIVO_CHARS));
        // token da sessão (troca quando a pessoa entra de novo ou muda de empresa): conversa nova
        const mcpConfigPath = sessaoDoMcp(p, g);
        const primaryResumeId = state.sessionId && dentroDaSessao ? state.sessionId : null;
        const fallbackResumeId = state.fallbackSessionId && dentroDaSessao ? state.fallbackSessionId : null;
        const [memoria, caderno] = await Promise.all([lerMemoria(deps, quem, g, log, mtag), lerCaderno(deps, quem, g, log, mtag)]);
        const { signal } = ativo.ctl;
        const t0 = now();
        try {
            const baseParams = {
                prompt,
                link: { empresa: g.empresa, ownerName: g.ownerName },
                mcpConfigPath, now: new Date(now()), tz: deps.tz, memoria, imagens,
                // glossário da empresa atendida agora (o portal manda junto da sessão)
                glossario: g.glossario ?? null,
                // histórico de conversas pesquisável: mesmo opt-in da memória
                historico: g.memoria === true,
                // relatórios em imagem e PDF: opt-in por empresa
                graficos: g.graficos === true,
                agenda: comAgenda ? state.agenda ?? [] : null,
                voz: !!deps.voz, caderno,
            };
            const { res, provider, retomou, jaLogouErro } = await slot(() => { if (signal.aborted) throw new Error('interrompida'); return executarComFallback({
                runPrimary: runClaude ? (resumeId) => runClaude(claudeArgs({ ...baseParams, model, resumeId }),
                    { cwd: p.dir, input: imagens.length ? entradaDoClaude(prompt, imagens) : null, signal, onFerramenta: ativo.andamento.ferramenta }) : null,
                runFallback: runFallback ? (resumeId) => runFallback({ ...baseParams, model: antigravityModel, resumeId }, { cwd: p.dir, signal }) : null,
                canRunFallback,
                primaryResumeId,
                fallbackResumeId,
                fallbackState,
                log,
                tag,
                signal,
            }); });
            if (signal.aborted) throw new Error('interrompida');
            ativo.enviando = true; ativo.andamento.fim();
            if (provider === 'antigravity') {
                if (!res.is_error) state.fallbackSessionId = res.session_id || state.fallbackSessionId;
            } else {
                state.sessionId = res.session_id || state.sessionId;
            }
            state.lastAt = now();
            const { limpo: respostaIa, pediu } = extrairVoz(replyTextOf(res));
            const { limpo: semMarcas, operacoes } = extrairMarcas(respostaIa);
            const { limpo: semAgenda, proposta, cancelar } = comAgenda ? extrairAgenda(semMarcas, { agora: now(), tz }) : { limpo: semMarcas, cancelar: [] };
            const { limpo: semOpcoes, modelo } = extrairOpcoes(semAgenda);
            const antes = state.agenda?.length ?? 0;
            if (cancelar.length && !res.is_error) state.agenda = (state.agenda ?? []).filter((a) => !cancelar.includes(a.id));
            const canceladas = antes - (state.agenda?.length ?? 0);
            const limpo = [semOpcoes, proposta?.erro ?? (proposta ? resumoDaProposta(proposta, tz) : ''), canceladas > 0 ? '_Agendamento cancelado._' : ''].filter(Boolean).join('\n\n');
            const aprende = g.memoria === true && !res.is_error;
            if (aprende && provider !== 'antigravity' && state.sessionId) anotarParaRevisar(state, { sessionId: state.sessionId, phone: r.phone, clientId: g.clientId });
            const repetido = aprende && !escolha && repetiuRelatorio(state, res.ferramentas, { dia: today, clientId: g.clientId });
            const menu = res.is_error ? null : proposta && !proposta.erro ? menuDeConfirmacao(state, { ...proposta, phone: r.phone }, g.clientId) : montarMenu(state, { repetido, modelo, ferramentas: res.ferramentas, escolha });
            const dica = menu ? '' : dicaDeFormatos(state, { ferramentas: res.ferramentas, texto: limpo, graficos: g.graficos === true, erro: !!res.is_error });
            save(p);
            log('resposta', { ...tag, fone: maskPhone(r.phone), ms: now() - t0, turnos: res.num_turns, falhas: res.caminhos?.falhas ?? null, retomou, erro: !!res.is_error, provedor: provider, escolheu: escolha ? escolha.chave ?? 'item' : null, opcoes: menu?.itens.length ?? 0, menu: menu?.motivo ?? null, ...medidas(limpo) });
            if (res.is_error && !jaLogouErro) log('erro do claude', { ...tag, motivo: errorKindOf(res) });
            const texto = res.is_error ? limpo : `${eco}${limpo}${dica ? `\n\n${dica}` : ''}`;
            const enviarTexto = (t) => reply(r.phone, t);
            await enviarComMenu({ menu, texto, enviarTexto, log: (m, x) => log(m, { ...tag, ...x }),
                enviar: (t) => (deps.anexos && !res.is_error ? deps.anexos.responder(number.instance, r.phone, t, enviarTexto) : enviarTexto(t)),
                enviarEnquete: deps.opcoes === 'enquete' ? (e) => evolution.sendPoll(number.instance, r.phone, e) : null });
            if (menu?.enquete) save(p); // id e chave do voto
            if (deps.voz && !res.is_error && (state.voz || pediu)) await deps.voz.falar(number.instance, r.phone, limpo);
            if (memoria !== null && !res.is_error) await aplicarOperacoes(deps, quem, operacoes, log, mtag);
            if (!res.is_error) await aprenderCaminhos(deps, quem, g, caderno, res.caminhos, log, mtag);
            // histórico de conversas: depois da resposta enviada, sem esperar o portal
            if (!res.is_error) registrarTurno(deps, quem, g, r.midia?.formato ? historicoDoDocumento(r.midia) : prompt, limpo || menu?.pergunta || '', log, mtag);
            Promise.resolve(onAnswered(number)).catch(() => {});
        } catch (e) {
            if (signal.aborted && !ativo.enviando) { log('interrompida', { ...mtag, ms: now() - t0 }); return; }
            log('falha', { ...tag, erro: e.message });
            await reply(r.phone, 'Não consegui consultar agora. Tente de novo em instantes.');
        }
    }

    /** Revisa no máximo uma conversa encerrada, e só com ninguém sendo atendido. */
    async function revisarConversas() {
        if (!runClaude || typeof deps.memoria?.ler !== 'function' || running || fallbackState?.claudeEmPausa()) return;
        if ([...people.values()].some((p) => p.revisao)) return;
        for (const p of people.values()) {
            if (p.ativo || queues.has(p.canon)) continue;
            const s = situacaoDaRevisao(p.state, now(), SESSION_TTL_MS);
            if (s === 'descarta') { p.state.revisar = null; save(p); continue; }
            if (s !== 'sim') continue;
            const alvo = p.state.revisar; alvo.tentativas++; save(p);
            const ctl = new AbortController();
            const fim = revisar({ deps, instance: number.instance, revisao: alvo, cwd: p.dir, signal: ctl.signal, log, tag: { ...tag, fone: maskPhone(alvo.phone) } });
            p.revisao = { ctl, fim };
            const r = await fim;
            p.revisao = null;
            if (p.state.revisar === alvo && (r === 'feita' || r === 'sem-memoria')) p.state.revisar = null;
            save(p);
            return;
        }
    }
    let relogio = null;
    if (deps.revisarMs > 0 || comAgenda) {
        // conversas que terminaram e agendamentos que venceram com o serviço reiniciando
        for (const canon of readdirSync(base)) if (/^\d{8,15}$/.test(canon) && existsSync(path.join(base, canon, 'state.json'))) person(canon);
    }
    let relogioAgenda = null;
    if (comAgenda) {
        relogioAgenda = setInterval(() => { verificarAgendas().catch((e) => log('agenda falhou', { ...tag, erro: e.message })); }, deps.agendaMs);
        relogioAgenda.unref();
    }
    if (deps.revisarMs > 0) {
        relogio = setInterval(() => { revisarConversas().catch((e) => log('revisao falhou', { ...tag, erro: e.message })); }, deps.revisarMs);
        relogio.unref();
    }
    const close = () => { clearInterval(relogio); clearInterval(relogioAgenda); for (const p of people.values()) p.revisao?.ctl.abort(); };

    /** Recebe um evento do Evolution; devolve a promessa do atendimento daquela pessoa (para testes). */
    function onEvent(body) {
        if (body?.event === 'connection.update') { log('conexao', { ...tag, state: body.data?.state }); return Promise.resolve(); }
        const r = classifyIncoming(body, sentIds);
        if (!r) return Promise.resolve();
        if (r.skip) { if (deps.debug) log('ignorada', { ...tag, motivo: r.skip }); return Promise.resolve(); }
        const canon = canonNumber(r.phone);
        const at = people.get(canon)?.ativo;
        const emCurso = at && !at.enviando && !at.ctl.signal.aborted ? at : null;
        const soTexto = !r.midia && !r.voto;
        if (emCurso && soTexto && ehParar(r.text)) {
            lotes.descartar(canon); emCurso.ctl.abort();
            return reply(r.phone, 'Parei. Pode mandar outra pergunta.').catch((e) => log('falha-fila', { ...tag, erro: e.message }));
        }
        // só texto corrido entra no lote; comando, mídia e toque soltam o que estava esperando, na ordem
        if (soTexto && !r.text.startsWith('/')) return lotes.juntar(canon, r);
        lotes.soltar(canon);
        return enfileirar(canon, r);
    }

    function enfileirar(canon, r) {
        const at = people.get(canon)?.ativo;
        if (at && !at.enviando && !at.ctl.signal.aborted && !r.midia && !r.voto && ehCorrecao(r.text)) { r = { ...r, anterior: at.prompt }; at.ctl.abort(); }
        const q = (queues.get(canon) ?? Promise.resolve()).then(() => handle(r)).catch((e) => log('falha-fila', { ...tag, erro: e.message }));
        queues.set(canon, q);
        q.finally(() => { if (queues.get(canon) === q) queues.delete(canon); });
        return q;
    }

    return { onEvent, sentIds, people, revisarConversas, verificarAgendas, close };
}
