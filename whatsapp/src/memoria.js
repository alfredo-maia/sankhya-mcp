// Memória de longo prazo do assistente (issue #106). Quem é a pessoa e qual empresa ela está usando
// o PORTAL decide (pela sessão dela); este serviço só informa instância + telefone. O modelo não
// recebe ferramenta de memória: as lembranças entram no prompt como dado, cada uma com um id curto,
// e ele marca o que mudar com <lembrar>…</lembrar>, <substituir id="…">…</substituir> e
// <esquecer id="…"/>, que são tiradas da resposta antes de ir para a pessoa. A memória tem orçamento
// de caracteres (no portal): cheia, o modelo consolida em vez de só acrescentar (modelo do Hermes).

export const MAX_OPERACOES_POR_RESPOSTA = 3;
export const MAX_CHARS_LEMBRANCA = 300;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
// as três marcas, na ordem em que aparecem; o id pode vir com aspas simples ou duplas
const MARCA = /<lembrar>([\s\S]*?)<\/lembrar>|<substituir\s+id\s*=\s*(["'])([^"'<>]*)\2\s*>([\s\S]*?)<\/substituir>|<esquecer\s+id\s*=\s*(["'])([^"'<>]*)\5\s*(?:\/>|>\s*<\/esquecer>)/gi;
// substituir/esquecer malformado mas fechado (sem id, id fora do formato): some com o conteúdo
const MARCA_MALFORMADA = /<(substituir|esquecer)\b[^>]*>[^<]*<\/\1>/gi;
// marca solta ou malformada (sem fechar, sem id): some do texto, sem efeito
const MARCA_SOLTA = /<\/?(?:lembrar|substituir|esquecer)\b[^>]*>/gi;
const curto = (x) => String(x).replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS_LEMBRANCA);

/**
 * Tira as marcas de memória do texto. Devolve o texto limpo e as operações, na ordem, no máximo 3
 * no total: { op: 'lembrar', texto } | { op: 'substituir', id, texto } | { op: 'esquecer', id }.
 * Id fora do formato ou texto vazio: a marca some e não vira operação.
 */
export function extrairMarcas(texto) {
    const operacoes = [];
    const push = (o) => { if (operacoes.length < MAX_OPERACOES_POR_RESPOSTA) operacoes.push(o); };
    const limpo = String(texto ?? '').replace(MARCA, (_, lembrar, _q1, idSub, textoSub, _q2, idEsq) => {
        if (lembrar !== undefined) {
            const t = curto(lembrar);
            if (t) push({ op: 'lembrar', texto: t });
        } else if (idSub !== undefined) {
            const t = curto(textoSub);
            if (ID.test(idSub) && t) push({ op: 'substituir', id: idSub, texto: t });
        } else if (idEsq !== undefined && ID.test(idEsq)) {
            push({ op: 'esquecer', id: idEsq });
        }
        return '';
    }).replace(MARCA_MALFORMADA, '').replace(MARCA_SOLTA, '').replace(/\n{3,}/g, '\n\n').trim();
    return { limpo, operacoes };
}

/** Comando para apagar a memória da pessoa. */
export const ehEsquecer = (texto) => /^\/esquecer\b/i.test(String(texto ?? '').trim());

/**
 * Cliente da memória no portal. `portal(path, body)` é o POST interno com X-Internal-Key.
 * Só manda instância, telefone e o texto: o escopo é montado lá. `empresa` (revisão da conversa) não
 * escolhe nada: se não for a empresa da sessão, o portal recusa.
 */
export function criarMemoria(portal) {
    return {
        ler: ({ instance, phone, empresa }) => portal('/internal/whatsapp/memoria/ler', { instance, phone, ...(empresa ? { empresa } : {}) }),
        lembrar: ({ instance, phone, texto, empresa }) => portal('/internal/whatsapp/memoria/lembrar', { instance, phone, texto, ...(empresa ? { empresa } : {}) }),
        esquecer: ({ instance, phone }) => portal('/internal/whatsapp/memoria/esquecer', { instance, phone }),
        substituir: ({ instance, phone, id, texto, empresa }) => portal('/internal/whatsapp/memoria/substituir', { instance, phone, id, texto, ...(empresa ? { empresa } : {}) }),
        esquecerItem: ({ instance, phone, id, empresa }) => portal('/internal/whatsapp/memoria/esquecer-item', { instance, phone, id, ...(empresa ? { empresa } : {}) }),
        // histórico de conversas: o portal descobre a pessoa e a empresa pela sessão, mascara e cifra
        registrarTurno: ({ instance, phone, pergunta, resposta }) => portal('/internal/whatsapp/historico/registrar', { instance, phone, pergunta, resposta }),
    };
}

/** Tamanho do turno guardado (o portal corta de novo depois de mascarar). */
export const MAX_TURNO_PERGUNTA = 1000;
export const MAX_TURNO_RESPOSTA = 2000;

/**
 * Registra o turno (pergunta da pessoa + resposta final, já sem as marcas de memória) no histórico
 * de conversas do portal, que o assistente pesquisa com sankhya_conversas_buscar. Só com a memória
 * ligada na empresa (mesmo opt-in). Best-effort: nunca lança; o log leva só o resultado.
 */
export async function registrarTurno(deps, quem, g, pergunta, resposta, log, tag) {
    if (g?.memoria !== true || typeof deps.memoria?.registrarTurno !== 'function') return;
    try {
        const r = await deps.memoria.registrarTurno({
            ...quem,
            pergunta: String(pergunta ?? '').slice(0, MAX_TURNO_PERGUNTA),
            resposta: String(resposta ?? '').slice(0, MAX_TURNO_RESPOSTA),
        });
        log('historico gravado', { ...tag, gravado: !!r?.gravado });
    } catch (e) {
        log('historico nao gravado', { ...tag, erro: String(e?.message ?? e).slice(0, 120) });
    }
}

/**
 * Lê as lembranças para a pergunta. null = sem memória nesta conversa (desligada ou portal fora):
 * a resposta segue sem ela. Com o portal novo vem { itens: [{id, texto}], usados, limite, cheia };
 * com o antigo, só a lista de textos.
 */
export async function lerMemoria(deps, quem, g, log, tag) {
    if (!deps.memoria || g?.memoria !== true) return null;
    try {
        const r = await deps.memoria.ler(quem);
        if (!r?.ativa) return null;
        if (Array.isArray(r.itens)) {
            const num = (x) => (Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
            return {
                itens: r.itens.filter((x) => typeof x?.texto === 'string').map((x) => ({ id: typeof x.id === 'string' ? x.id : '', texto: x.texto })),
                usados: num(r.usados), limite: num(r.limite), cheia: r.cheia === true,
            };
        }
        return Array.isArray(r.lembrancas) ? r.lembrancas.filter((x) => typeof x === 'string') : [];
    } catch (e) {
        log('memoria indisponivel', { ...tag, erro: e.message });
        return null;
    }
}

/**
 * Aplica as operações marcadas, em ordem (esquecer antes de lembrar libera espaço). Best-effort:
 * nunca derruba a resposta. O log leva só o resultado, nunca o texto.
 */
export async function aplicarOperacoes(deps, quem, operacoes, log, tag) {
    if (!deps.memoria || !operacoes.length) return;
    // esquecer e substituir primeiro: liberam espaço antes de acrescentar (orçamento de caracteres)
    const ordem = { esquecer: 0, substituir: 1, lembrar: 2 };
    for (const o of [...operacoes].sort((a, b) => (ordem[a.op] ?? 3) - (ordem[b.op] ?? 3))) {
        try {
            if (o.op === 'lembrar') {
                const r = await deps.memoria.lembrar({ ...quem, texto: o.texto });
                log('memoria gravada', { ...tag, gravada: !!r?.gravada, ...(r?.motivo ? { motivo: String(r.motivo) } : {}) });
            } else if (o.op === 'substituir') {
                if (typeof deps.memoria.substituir !== 'function') continue;
                const r = await deps.memoria.substituir({ ...quem, id: o.id, texto: o.texto });
                log('memoria substituida', { ...tag, substituida: !!r?.substituida, ...(r?.motivo ? { motivo: String(r.motivo) } : {}) });
            } else if (o.op === 'esquecer') {
                if (typeof deps.memoria.esquecerItem !== 'function') continue;
                const r = await deps.memoria.esquecerItem({ ...quem, id: o.id });
                log('memoria esquecida', { ...tag, apagada: !!r?.apagada });
            }
        } catch (e) {
            log('memoria nao alterada', { ...tag, op: o.op, erro: e.message });
        }
    }
}

/** /esquecer: apaga e devolve o texto para a pessoa. */
export async function esquecerMemoria(deps, quem, g, log, tag) {
    const desligada = 'A memória do assistente não está ligada para esta empresa; não há nada guardado.';
    if (!deps.memoria) return desligada;
    try {
        // chama o portal mesmo com a memória desligada: o histórico gravado enquanto ela estava ligada também sai
        const r = await deps.memoria.esquecer(quem);
        if (g?.memoria !== true && !r?.apagadas && !r?.conversas) return desligada;
        log('memoria apagada', { ...tag, apagadas: r?.apagadas ?? 0, conversas: r?.conversas ?? 0 });
        // o portal apaga junto o histórico de conversas da pessoa nesta empresa
        return r?.apagadas || r?.conversas ? 'Pronto: apaguei tudo o que eu lembrava sobre você nesta empresa, inclusive o histórico das nossas conversas.' : 'Não havia nada guardado sobre você nesta empresa.';
    } catch (e) {
        log('memoria nao apagada', { ...tag, erro: e.message });
        return 'Não consegui apagar agora. Tente de novo em instantes.';
    }
}
