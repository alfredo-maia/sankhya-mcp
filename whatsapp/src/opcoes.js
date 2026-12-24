// Opções que a pessoa escolhe tocando. A enquete só aparece quando a conversa precisa de uma escolha:
// itens que a IA achou, formato de um arquivo pedido sem formato, ou confirmação de agendamento
// (agenda.js). Resposta com número NÃO leva enquete: até 24/12/2026 levava, por regra do serviço, e a
// conversa ficou repetitiva. No número da empresa vai como enquete, como faz o Hermes; o número
// digitado também vale. O menu que vale é sempre o da última resposta.
//
// Fora da API oficial, o WhatsApp recusa a lista nativa e os botões não abrem no WhatsApp Web
// (testado em 24/12/2026). O voto chega cifrado: a chave vem na resposta do envio e fica só no
// estado da pessoa; nenhuma mensagem é gravada na Evolution.
import { createDecipheriv, createHash, createHmac } from 'node:crypto';

export const MAX_OPCOES = 10;
export const MAX_ROTULO = 60;
/** Enquetes anteriores do mesmo relatório que ainda aceitam toque. */
const MAX_ANTIGAS = 3;

const SALVAR = { chave: 'salvar', rotulo: 'Salvar este relatório', prompt: 'Sim, salve esse relatório nos meus relatórios salvos, com os mesmos filtros.' };
const MARCA = /<opcoes(?:\s+pergunta="([^"]*)")?\s*>([\s\S]*?)<\/opcoes>/gi;
const limpa = (t, max) => String(t ?? '').replace(/[<>*_~`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** Tira da resposta a marca <opcoes>A | B</opcoes>. Menos de 2 itens = sem menu. */
export function extrairOpcoes(texto) {
    let modelo = null;
    let limpo = String(texto ?? '').replace(MARCA, (_, pergunta, corpo) => {
        const itens = [...new Set(corpo.split(/[|\n]/).map((x) => limpa(x, MAX_ROTULO)).filter(Boolean))].slice(0, MAX_OPCOES);
        if (!modelo && itens.length >= 2) modelo = { pergunta: limpa(pergunta, 120) || 'Qual destas opções?', itens };
        return '';
    }).replace(/<\/?opcoes[^>]*>/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    // a resposta termina com a própria pergunta: ela vira o título da enquete, em vez de sair duas vezes
    const fim = modelo ? /(?:^|\n)([^\n]{1,200}\?)[*_]*$/.exec(limpo) : null;
    if (fim) { modelo.pergunta = limpa(fim[1], 200); limpo = limpo.slice(0, fim.index).trim(); }
    return { limpo, modelo };
}

/** A resposta foi um relatório? Pelas ferramentas; sem essa informação (reserva), pela lista numerada. */
function ehRelatorio(ferramentas, texto) {
    if (Array.isArray(ferramentas)) return ferramentas.some((f) => f.nome === 'mge_crud_resumir' || f.nome === 'mge_relatorio_gerar');
    return (String(texto).match(/^\s*\d+[.)] .*\d/gm) ?? []).length >= 3;
}

/** Dias diferentes em que o mesmo relatório foi pedido até sugerir salvar; e quantos lembrar. */
export const DIAS_PARA_SUGERIR = 3;
const MAX_RELATORIOS = 20;

/** Conta o relatório pedido (só o hash e os dias). true = hora de sugerir salvar, uma vez por relatório. */
export function repetiuRelatorio(state, ferramentas, { dia, clientId }) {
    const f = (ferramentas ?? []).findLast((x) => x.assinatura);
    if (!f) return false;
    const id = `${clientId}:${f.assinatura}`;
    const lista = state.relatorios ?? [];
    const r = lista.find((x) => x.id === id) ?? { id, dias: [] };
    if (!r.dias.includes(dia)) r.dias = [...r.dias, dia].slice(-DIAS_PARA_SUGERIR);
    state.relatorios = [r, ...lista.filter((x) => x !== r)].slice(0, MAX_RELATORIOS);
    return r.dias.length >= DIAS_PARA_SUGERIR && !r.sugerido;
}

/** Uma vez por pessoa, no primeiro relatório: sem o menu, ela precisa saber que pode pedir. */
export const DICA_FORMATOS = '_Se precisar, peça em gráfico, PDF ou Excel._';
export function dicaDeFormatos(state, { ferramentas, texto, graficos, erro = false }) {
    if (state.dicaFormatos || state.menuFeitas || !graficos || erro) return ''; // menuFeitas: já viu o menu antigo
    if ((ferramentas ?? []).some((f) => f.nome === 'mge_relatorio_gerar')) { state.dicaFormatos = true; return ''; } // já sabe
    if (!ehRelatorio(ferramentas, texto)) return '';
    state.dicaFormatos = true; return DICA_FORMATOS;
}

/**
 * Menu para a resposta que acabou de sair; guarda em state.menu (null = sem menu, o normal).
 * `escolha` é o que resolverEscolha devolveu, quando a pergunta veio do menu anterior.
 * `repetido`: o mesmo relatório em dias diferentes; sugere salvar em uma linha, uma vez por relatório.
 */
export function montarMenu(state, { modelo, ferramentas, escolha = null, repetido = false }) {
    // as enquetes do mesmo assunto continuam na tela: outra opção delas ainda vale (sem repetir a usada)
    const antigas = escolha ? [state.menu, ...(state.menusAntigos ?? [])].filter((m) => m?.enquete) : [];
    for (const m of antigas) if (m.enquete.id === escolha.pollId) m.usados = [...(m.usados ?? []), escolha.rotulo];
    state.menusAntigos = antigas.slice(0, MAX_ANTIGAS);
    state.menu = null;
    const jaSalvo = (ferramentas ?? []).some((f) => f.nome === 'sankhya_receita_ler' || f.nome === 'sankhya_receita_salvar');
    if (modelo) state.menu = { motivo: 'escolha', pergunta: modelo.pergunta, itens: modelo.itens.map((rotulo) => ({ rotulo, prompt: `Escolhi: ${rotulo}` })) };
    else if (repetido && !jaSalvo) {
        state.relatorios[0].sugerido = true;
        state.menu = { motivo: 'salvar', pergunta: 'Você pede este relatório com frequência. Para salvar e pedir só pelo nome, responda *1*.', itens: [{ ...SALVAR }] };
    }
    return state.menu;
}

/** Nova conversa: esquece o menu. */
export function limparMenu(state) { state.menu = null; state.menusAntigos = []; }

export const MENU_VENCIDO = 'Essas opções são de uma resposta anterior. Peça o relatório de novo, por favor.';

/** Bytes que vieram por JSON ou WebSocket: Buffer, base64, {type:'Buffer',data} ou {"0":b0,...}. */
function bytes(v) {
    if (v == null) return null;
    if (typeof v === 'string') return Buffer.from(v, 'base64');
    if (v instanceof Uint8Array || Array.isArray(v)) return Buffer.from(v);
    if (v instanceof ArrayBuffer) return Buffer.from(new Uint8Array(v));
    if (Array.isArray(v.data)) return Buffer.from(v.data);
    return Buffer.from(Object.keys(v).sort((a, b) => a - b).map((k) => v[k]));
}
const jid = (j) => String(j).replace(/:\d+@/, '@');
const hmac = (chave, dado) => createHmac('sha256', chave).update(dado).digest();
const sha = (t) => createHash('sha256').update(t).digest('hex');

/** Resumos (sha256) das opções marcadas, do PollVoteMessage do protobuf: campo 1, bytes, repetido. */
function marcadas(buf) {
    const out = [];
    for (let i = 0; i + 2 <= buf.length; i += 2 + buf[i + 1]) {
        if (buf[i] !== 0x0a || buf[i + 1] !== 32) throw new Error('voto fora do formato');
        out.push(buf.subarray(i + 2, i + 34).toString('hex'));
    }
    return out;
}

/**
 * Abre o voto (mesmo esquema do decryptPollVote do Baileys). O WhatsApp pode ter usado o número ou o
 * LID de cada lado; o GCM só abre com o par certo, então tentamos os poucos possíveis.
 * @returns lista de sha256 das opções | null (nenhum par abriu)
 */
export function abrirVoto({ encPayload, encIv, pollId, segredo, criadores, votantes }) {
    const dados = bytes(encPayload); const iv = bytes(encIv);
    if (!segredo || !dados || dados.length < 16 || !iv) return null;
    const base = hmac(Buffer.alloc(32), Buffer.from(segredo, 'base64'));
    for (const c of new Set(criadores.map(jid))) for (const v of new Set(votantes.map(jid))) {
        try {
            const d = createDecipheriv('aes-256-gcm', hmac(base, Buffer.concat([Buffer.from(`${pollId}${c}${v}Poll Vote`), Buffer.from([1])])), iv);
            d.setAAD(Buffer.from(`${pollId}\0${v}`)); d.setAuthTag(dados.subarray(-16));
            return marcadas(Buffer.concat([d.update(dados.subarray(0, -16)), d.final()]));
        } catch { /* par errado */ }
    }
    return null;
}

/**
 * O que a pessoa escolheu: número digitado ou voto na enquete.
 * @returns null (não é escolha: segue como pergunta) | { prompt, chave? }
 *   | { aviso } (responder isto) | { ignorar: true } (desmarcou, repetiu a opção já atendida ou já foi avisada)
 */
export function resolverEscolha(state, { text, voto = null, dentroDaSessao }) {
    const menu = dentroDaSessao ? state.menu : null;
    if (voto) {
        const dela = dentroDaSessao ? [state.menu, ...(state.menusAntigos ?? [])].find((m) => m?.enquete?.id === voto.pollId) : null;
        // quem espera costuma tocar várias vezes: um aviso por enquete basta
        const avisar = (aviso, extra) => {
            if (state.enqueteAvisada === voto.pollId) return { ignorar: true };
            state.enqueteAvisada = voto.pollId;
            return { aviso, ...extra };
        };
        if (!dela) return avisar(MENU_VENCIDO);
        const votos = abrirVoto({ ...voto, segredo: dela.enquete.segredo });
        if (!votos) return avisar(`Não consegui ler o seu toque.\n\n${menuEmTexto(dela)}`, { ilegivel: true });
        if (!votos.length) return { ignorar: true };
        const item = dela.itens.find((x) => sha(x.rotulo) === votos[0]);
        if (!item) return avisar(MENU_VENCIDO);
        if (dela.usados?.includes(item.rotulo)) return { ignorar: true };
        return { prompt: item.prompt, chave: item.chave, rotulo: item.rotulo, pollId: voto.pollId, ...(item.acao ? { acao: item.acao } : {}) };
    }
    const n = /^\s*(\d{1,2})\s*[.)]?\s*$/.exec(String(text ?? ''));
    const item = n && menu ? menu.itens[Number(n[1]) - 1] : null;
    return item ? { prompt: item.prompt, chave: item.chave, rotulo: item.rotulo, pollId: menu.enquete?.id, ...(item.acao ? { acao: item.acao } : {}) } : null;
}

/** Menu em texto, para o fim da própria resposta. */
export function menuEmTexto(menu) {
    if (menu.itens.length === 1) return `_${menu.pergunta}_`;
    return `*${menu.pergunta}*\n${menu.itens.map((x, i) => `${i + 1}. ${x.rotulo}`).join('\n')}\n_Responda com o número._`;
}

/** Id e chave do voto, da resposta do /message/sendPoll. */
export function enqueteDe(envio) {
    let segredo = bytes(envio?.message?.messageContextInfo?.messageSecret);
    if (segredo?.length === 44) segredo = Buffer.from(segredo.toString('utf8'), 'base64'); // base64 dentro de base64
    return { id: envio?.key?.id ?? null, segredo: segredo?.length === 32 ? segredo.toString('base64') : null };
}

/**
 * Envia a resposta com o menu. Com `enviarEnquete`, 2 opções ou mais vão como enquete depois da
 * resposta; se o envio falhar (ou vier sem a chave do voto), as opções saem em texto.
 * @param enviar (texto) => Promise — envio completo da resposta (com anexos)
 * @param enviarTexto (texto) => Promise — só texto
 * @param enviarEnquete ({ name, selectableCount, values }) => Promise<resposta da Evolution>
 */
export async function enviarComMenu({ menu, texto, enviar, enviarTexto, enviarEnquete = null, log = () => {} }) {
    if (!menu) return enviar(texto);
    if (!enviarEnquete || menu.itens.length < 2) return enviar(`${texto}\n\n${menuEmTexto(menu)}`.trim());
    if (texto.trim()) await enviar(texto);
    try {
        menu.enquete = enqueteDe(await enviarEnquete({ name: menu.pergunta, selectableCount: 1, values: menu.itens.map((x) => x.rotulo) }));
        if (!menu.enquete.segredo) throw new Error('sem a chave do voto');
    } catch (e) {
        log('enquete nao enviada', { erro: String(e?.message ?? e).slice(0, 120) });
        await enviarTexto(menuEmTexto(menu));
    }
}
