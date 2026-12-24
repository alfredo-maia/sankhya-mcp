// Opções no fim da resposta (gráfico, PDF, salvar relatório, ou os itens que a IA achou).
// Quem decide oferecer gráfico, PDF e salvar é o serviço, pelas ferramentas que a resposta usou:
// não depende de a IA lembrar. A pessoa responde com o número ou, com WA_OPCOES=lista, toca na
// lista nativa do WhatsApp. O menu que vale é sempre o da última resposta.
//
// Por que não enquete: com a gravação de mensagens desligada, a Evolution entrega o voto cifrado e
// sem o LID de quem votou, que faz parte da chave.
import { randomBytes } from 'node:crypto';

export const MAX_OPCOES = 10;
export const MAX_ROTULO = 60;
/** Relatórios seguidos em que a pessoa não usou o menu: depois disso, só na próxima conversa. */
export const MAX_IGNORADOS = 2;

const PADRAO = {
    grafico: { rotulo: 'Ver em gráfico', prompt: 'Mostre esse mesmo relatório em gráfico (imagem), com os mesmos filtros.' },
    pdf: { rotulo: 'Receber em PDF', prompt: 'Mande esse mesmo relatório em PDF, com os mesmos filtros.' },
    salvar: { rotulo: 'Salvar este relatório', prompt: 'Sim, salve esse relatório nos meus relatórios salvos, com os mesmos filtros.' },
};
const MARCA = /<opcoes(?:\s+pergunta="([^"]*)")?\s*>([\s\S]*?)<\/opcoes>/gi;
const limpa = (t, max) => String(t ?? '').replace(/[<>*_~`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** Tira da resposta a marca <opcoes>A | B</opcoes>. Menos de 2 itens = sem menu. */
export function extrairOpcoes(texto) {
    let modelo = null;
    const limpo = String(texto ?? '').replace(MARCA, (_, pergunta, corpo) => {
        const itens = [...new Set(corpo.split(/[|\n]/).map((x) => limpa(x, MAX_ROTULO)).filter(Boolean))].slice(0, MAX_OPCOES);
        if (!modelo && itens.length >= 2) modelo = { pergunta: limpa(pergunta, 120) || 'Qual destas opções?', itens };
        return '';
    }).replace(/<\/?opcoes[^>]*>/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    return { limpo, modelo };
}

/** A resposta foi um relatório? Pelas ferramentas; sem essa informação (reserva), pela lista numerada. */
function ehRelatorio(ferramentas, texto) {
    if (Array.isArray(ferramentas)) return ferramentas.some((f) => f.nome === 'mge_crud_resumir' || f.nome === 'mge_relatorio_gerar');
    return (String(texto).match(/^\s*\d+[.)] .*\d/gm) ?? []).length >= 3;
}

/**
 * Menu para a resposta que acabou de sair; guarda em state.menu (null = sem menu).
 * `escolha` é o que resolverEscolha devolveu, quando a pergunta veio do menu anterior.
 */
export function montarMenu(state, { modelo, ferramentas, texto, graficos, escolha = null }) {
    const usou = (nome) => (ferramentas ?? []).filter((f) => f.nome === nome);
    const daSequencia = Boolean(escolha?.chave);
    const feitas = new Set(daSequencia ? state.menuFeitas ?? [] : []);
    if (escolha?.chave) feitas.add(escolha.chave);
    for (const f of usou('mge_relatorio_gerar')) {
        if (f.formato !== 'pdf') feitas.add('grafico');
        if (f.formato === 'pdf' || f.formato === 'ambos') feitas.add('pdf');
    }
    if (usou('sankhya_receita_ler').length || usou('sankhya_receita_salvar').length) feitas.add('salvar');
    // relatório novo com o menu anterior sem uso conta como ignorado
    if (escolha) state.menuIgnorados = 0;
    else if (state.menu?.padrao) state.menuIgnorados = (state.menuIgnorados ?? 0) + 1;
    state.menu = null; state.menuFeitas = [...feitas];

    let menu = null;
    if (modelo) menu = { padrao: false, pergunta: modelo.pergunta, itens: modelo.itens.map((rotulo) => ({ rotulo, prompt: `Escolhi: ${rotulo}` })) };
    else if ((daSequencia || ehRelatorio(ferramentas, texto)) && (state.menuIgnorados ?? 0) < MAX_IGNORADOS) {
        const chaves = ['grafico', 'pdf', 'salvar'].filter((c) => !feitas.has(c) && (c === 'salvar' || graficos));
        if (chaves.length) menu = { padrao: true, pergunta: 'Quer mais alguma coisa com este relatório?', itens: chaves.map((chave) => ({ chave, ...PADRAO[chave] })) };
    }
    if (menu) state.menu = { id: randomBytes(4).toString('hex'), ...menu };
    return state.menu;
}

/** Nova conversa: esquece o menu e volta a oferecer. */
export function limparMenu(state) { state.menu = null; state.menuFeitas = []; state.menuIgnorados = 0; }

export const MENU_VENCIDO = 'Essas opções são de uma resposta anterior. Peça o relatório de novo, por favor.';

/**
 * O que a pessoa escolheu: número digitado ou linha tocada na lista (`linha` = "op-<menu>-<n>").
 * @returns null (não é escolha: segue como pergunta) | { vencido: true } | { prompt, chave? }
 */
export function resolverEscolha(state, { text, linha = null, dentroDaSessao }) {
    const menu = dentroDaSessao ? state.menu : null;
    if (linha) {
        const m = /^op-([0-9a-f]{8})-(\d{1,2})$/.exec(linha);
        const item = m && menu?.id === m[1] ? menu.itens[Number(m[2]) - 1] : null;
        return item ? { prompt: item.prompt, chave: item.chave } : { vencido: true };
    }
    const n = /^\s*(\d{1,2})\s*[.)]?\s*$/.exec(String(text ?? ''));
    const item = n && menu ? menu.itens[Number(n[1]) - 1] : null;
    return item ? { prompt: item.prompt, chave: item.chave } : null;
}

/** Menu em texto, para o fim da própria resposta. */
export function menuEmTexto(menu) {
    if (menu.itens.length === 1) return `Para ${menu.itens[0].rotulo.replace(/^./, (c) => c.toLowerCase())}, responda *1*.`;
    return `*${menu.pergunta}*\n${menu.itens.map((x, i) => `${i + 1}. ${x.rotulo}`).join('\n')}\n_Responda com o número._`;
}

/** Menu como lista nativa ("Selecionar"), no corpo que o /message/sendList da Evolution espera. */
export function menuEmLista(menu) {
    return {
        title: 'Opções', description: menu.pergunta, buttonText: 'Selecionar', footerText: 'Ou responda com o número',
        sections: [{ title: 'Opções', rows: menu.itens.map((x, i) => ({ title: `${i + 1}. ${x.rotulo}`.slice(0, 24), description: x.rotulo, rowId: `op-${menu.id}-${i + 1}` })) }],
    };
}

/**
 * Envia a resposta com o menu. Na lista, se o envio falhar, as opções saem em texto.
 * @param enviar (texto) => Promise — envio completo da resposta (com anexos)
 * @param enviarTexto (texto) => Promise — só texto
 */
export async function enviarComMenu({ menu, texto, modo, enviar, enviarTexto, enviarLista, log = () => {} }) {
    if (!menu) return enviar(texto);
    if (modo !== 'lista' || menu.itens.length < 2 || !enviarLista) return enviar(`${texto}\n\n${menuEmTexto(menu)}`);
    await enviar(texto);
    try { await enviarLista(menuEmLista(menu)); } catch (e) {
        log('lista nao enviada', { erro: String(e?.message ?? e).slice(0, 120) });
        await enviarTexto(menuEmTexto(menu));
    }
}
