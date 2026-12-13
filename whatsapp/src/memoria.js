// Memória de longo prazo do assistente (issue #106). Quem é a pessoa e qual empresa ela está usando
// o PORTAL decide (pela sessão dela); este serviço só informa instância + telefone. O modelo não
// recebe ferramenta de memória: as lembranças entram no prompt como dado e ele marca o que guardar
// numa linha <lembrar>…</lembrar>, que é tirada da resposta antes de ir para a pessoa.

export const MAX_LEMBRANCAS_POR_RESPOSTA = 2;
export const MAX_CHARS_LEMBRANCA = 300;
const TAG = /<lembrar>([\s\S]*?)<\/lembrar>/gi;
const TAG_SOLTA = /<\/?lembrar>/gi;

/** Tira as marcas <lembrar> do texto. Devolve o texto limpo e as lembranças (no máx. 2, curtas). */
export function extrairLembrancas(texto) {
    const lembrancas = [];
    const limpo = String(texto ?? '').replace(TAG, (_, x) => {
        const t = String(x).replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS_LEMBRANCA);
        if (t && lembrancas.length < MAX_LEMBRANCAS_POR_RESPOSTA) lembrancas.push(t);
        return '';
    }).replace(TAG_SOLTA, '').replace(/\n{3,}/g, '\n\n').trim();
    return { limpo, lembrancas };
}

/** Comando para apagar a memória da pessoa. */
export const ehEsquecer = (texto) => /^\/esquecer\b/i.test(String(texto ?? '').trim());

/**
 * Cliente da memória no portal. `portal(path, body)` é o POST interno com X-Internal-Key.
 * Só manda instância, telefone e o texto: o escopo é montado lá.
 */
export function criarMemoria(portal) {
    return {
        ler: ({ instance, phone }) => portal('/internal/whatsapp/memoria/ler', { instance, phone }),
        lembrar: ({ instance, phone, texto }) => portal('/internal/whatsapp/memoria/lembrar', { instance, phone, texto }),
        esquecer: ({ instance, phone }) => portal('/internal/whatsapp/memoria/esquecer', { instance, phone }),
    };
}

/**
 * Lê as lembranças para a pergunta. null = sem memória nesta conversa (desligada ou portal fora):
 * a resposta segue sem ela.
 */
export async function lerMemoria(deps, quem, g, log, tag) {
    if (!deps.memoria || g?.memoria !== true) return null;
    try {
        const r = await deps.memoria.ler(quem);
        return r?.ativa ? (Array.isArray(r.lembrancas) ? r.lembrancas.filter((x) => typeof x === 'string') : []) : null;
    } catch (e) {
        log('memoria indisponivel', { ...tag, erro: e.message });
        return null;
    }
}

/** Grava as lembranças marcadas (best-effort; nunca atrasa nem derruba a resposta). */
export function gravarLembrancas(deps, quem, lembrancas, log, tag) {
    if (!deps.memoria || !lembrancas.length) return Promise.resolve();
    return Promise.all(lembrancas.map((texto) => deps.memoria.lembrar({ ...quem, texto })
        .then((r) => log('memoria gravada', { ...tag, gravada: !!r?.gravada }))
        .catch((e) => log('memoria nao gravada', { ...tag, erro: e.message })))).then(() => undefined);
}

/** /esquecer: apaga e devolve o texto para a pessoa. */
export async function esquecerMemoria(deps, quem, g, log, tag) {
    if (!deps.memoria || g?.memoria !== true) return 'A memória do assistente não está ligada para esta empresa; não há nada guardado.';
    try {
        const r = await deps.memoria.esquecer(quem);
        log('memoria apagada', { ...tag, apagadas: r?.apagadas ?? 0 });
        return r?.apagadas ? 'Pronto: apaguei tudo o que eu lembrava sobre você nesta empresa.' : 'Não havia nada guardado sobre você nesta empresa.';
    } catch (e) {
        log('memoria nao apagada', { ...tag, erro: e.message });
        return 'Não consegui apagar agora. Tente de novo em instantes.';
    }
}
