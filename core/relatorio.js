// Relatório com gráfico (mge_relatorio_gerar): calcula a partir dos registros lidos no ERP e monta o
// que a imagem e o PDF mostram. Quem pede escolhe filtro, agrupamento e textos; os números saem
// sempre da consulta. Mesmos argumentos de leitura do mge_crud_resumir, para valerem as mesmas travas
// do gateway (telas, Central de Certificações, tabelas protegidas).
import { criarResumo, lerCampo, percorrer, validarResumo } from './crud-paging.js';
import { isPersonalField, maskPatterns } from './lgpd-mask.js';
import { numero, valor, variacao } from './relatorio-desenho.js';

export const MAX_BARRAS = 15;
export const MAX_LINHAS_PDF = 300;
const MAX_PONTOS = 400;
const PRAZO_MS = 90000;
const PRAZO_COMPARACAO_MS = 60000;

/** Texto escolhido por quem pede: uma linha, sem emoji (a fonte não tem) e sem dado pessoal. */
export const textoCurto = (t, max) => maskPatterns(String(t ?? '').replace(/[\p{Extended_Pictographic}\p{Cc}\u200d\ufe0f]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max));

export function validarRelatorio(args) {
    const e = (t) => ({ erro: t });
    const a = validarResumo({ ...args, ordenarPor: undefined, limite: undefined });
    if (a.erro) return a;
    if (a.agrupar.length > 2) return e('agruparPor aceita até 2 campos no relatório: o nome, ou o código e o nome (ex.: ["CODVEND", "Vendedor.APELIDO"]).');
    if (a.somar.length > 1) return e('somar aceita um campo só no relatório. Gere um relatório para cada valor.');
    const evolucao = args.evolucaoPor ? lerCampo(args.evolucaoPor) : null;
    if (args.evolucaoPor && (!evolucao?.periodo || evolucao.ligacao)) return e('evolucaoPor deve ser um campo de data da própria entidade com o período: DTNEG:dia, DTNEG:mes ou DTNEG:ano.');
    if (a.agrupar.some((c) => c.periodo)) return e('Para evolução no tempo use evolucaoPor (ex.: DTNEG:mes); agruparPor é só para o ranking.');
    const pessoal = [...a.agrupar, ...a.somar, evolucao].find((c) => c && isPersonalField(c.campo));
    if (pessoal) return e(`O relatório não pode mostrar dado pessoal (${pessoal.campo}). Use o código ou o nome.`);
    if (!textoCurto(args.titulo, 90)) return e('Informe o titulo do relatório.');
    const formato = args.formato ?? 'imagem';
    if (!['imagem', 'pdf', 'ambos'].includes(formato)) return e('formato deve ser "imagem", "pdf" ou "ambos".');
    if (args.unidade !== undefined && !['reais', 'numero'].includes(args.unidade)) return e('unidade deve ser "reais" ou "numero".');
    const outros = args.parametrosComparacao;
    if (outros !== undefined && (!Array.isArray(outros) || outros.length !== a.parameters.length || !outros.length)) {
        return e('parametrosComparacao deve ter a mesma quantidade de itens de parameters, na mesma ordem, com as datas do outro período.');
    }
    if (outros && !textoCurto(args.rotuloComparacao, 40)) return e('Informe rotuloComparacao (ex.: "outubro de 2026").');
    return {
        ...a, evolucao, formato, parametrosComparacao: outros ?? null,
        limite: Math.min(Math.max(Number.isInteger(args.limite) ? args.limite : 10, 1), MAX_BARRAS),
        unidade: args.unidade ?? (a.somar.length && /^(?:VLR|VALOR|TOT|CUSTO|PRECO)/.test(a.somar[0].campo) ? 'reais' : 'numero'),
        titulo: textoCurto(args.titulo, 90), subtitulo: textoCurto(args.subtitulo, 90), filtros: textoCurto(args.filtros, 240),
        rotuloComparacao: textoCurto(args.rotuloComparacao, 40),
        rotuloValor: textoCurto(args.rotuloValor, 30) || 'Total', rotuloRegistros: textoCurto(args.rotuloRegistros, 30) || 'Registros',
        rotuloGrupo: textoCurto(args.rotuloGrupo, 30),
    };
}

const DIA = 86_400_000;
/** Ponto do tempo (dd/mm/aaaa, mm/aaaa, aaaa) em número crescente; null = sem data. */
function posicao(t, periodo) {
    const p = String(t).split('/').map(Number);
    if (p.some((n) => !Number.isInteger(n)) || p.length !== { dia: 3, mes: 2, ano: 1 }[periodo]) return null;
    return periodo === 'dia' ? Date.UTC(p[2], p[1] - 1, p[0]) / DIA : periodo === 'mes' ? p[1] * 12 + p[0] - 1 : p[0];
}
const dois = (n) => String(n).padStart(2, '0');
function rotuloDe(pos, periodo, comAno) {
    if (periodo === 'ano') return String(pos);
    if (periodo === 'mes') return `${dois((pos % 12) + 1)}/${String(Math.floor(pos / 12)).slice(comAno ? 0 : -2)}`;
    const d = new Date(pos * DIA);
    return `${dois(d.getUTCDate())}/${dois(d.getUTCMonth() + 1)}`;
}
/** Série em ordem de data. Dia ou mês sem registro entra como zero: foi lido e não houve movimento. */
export function serieNoTempo(grupos, periodo) {
    const m = new Map(); let semData = 0;
    for (const g of grupos) { const p = posicao(g.chave, periodo); if (p === null) semData++; else m.set(p, g.valor); }
    if (!m.size) return { pontos: [], semData };
    const ks = [...m.keys()]; const de = Math.min(...ks); const ate = Math.max(...ks);
    if (ate - de + 1 > MAX_PONTOS) return { pontos: [], semData, longa: true };
    const pontos = [];
    for (let p = de; p <= ate; p++) pontos.push({ rotulo: rotuloDe(p, periodo), valor: m.get(p) ?? 0 });
    return { pontos, semData };
}

const arred = (n) => Math.round(n * 100) / 100;

/** Nome de cada grupo: o último campo; vazio ou repetido mostra também o código. */
function nomear(grupos, agrupar) {
    const vezes = new Map();
    for (const g of grupos) vezes.set(g.chave.at(-1), (vezes.get(g.chave.at(-1)) ?? 0) + 1);
    return (g) => {
        const nome = g.chave.at(-1);
        if (agrupar.length === 1) return maskPatterns(nome === '(vazio)' ? 'Não informado' : nome);
        const cod = g.chave[0];
        if (nome === '(vazio)') return cod === '(vazio)' ? 'Não informado' : maskPatterns(`Código ${cod}`);
        return maskPatterns(vezes.get(nome) > 1 && cod !== nome ? `${nome} (${cod})` : nome);
    };
}

async function ler(a, io, parameters, prazoMs, comEvolucao) {
    const geral = criarResumo(a.agrupar, a.somar);
    const tempo = comEvolucao && a.evolucao ? criarResumo([a.evolucao], a.somar) : null;
    const campos = [...a.agrupar, ...a.somar, ...(tempo ? [a.evolucao] : [])];
    const r = await percorrer({ ...a, parameters, campos, prazoMs }, io, (linhas) => { geral.add(linhas); tempo?.add(linhas); });
    const val = (g) => (a.somar.length ? g.soma[a.somar[0].spec] : g.contagem);
    const arrumar = (res) => res.grupos.map((g) => ({ chave: Object.values(g.grupo), contagem: g.contagem, valor: val(g) }));
    const g = geral.resultado(a.ordem, Infinity);
    return { ...r, total: val(g.totais), contagem: g.totais.contagem, grupos: arrumar(g),
        evolucao: tempo ? arrumar(tempo.resultado(a.ordem, Infinity)).map((x) => ({ chave: x.chave[0], valor: x.valor })) : [] };
}

/** Lê o ERP e monta os dados do desenho e o resumo que volta para a conversa. */
export async function montarRelatorio(a, io, { marca = null, restrito = false, agora = new Date(), tz = 'America/Sao_Paulo' } = {}) {
    const r = await ler(a, io, a.parameters, PRAZO_MS, true);
    if (!r.lidas) return { vazio: true };
    let antes = null; let semComparacao = null;
    if (a.parametrosComparacao) {
        // comparar com uma leitura cortada daria uma variação errada: nesse caso fica sem ela
        if (!r.completo) semComparacao = 'o período principal veio parcial';
        else {
            antes = await ler(a, io, a.parametrosComparacao, PRAZO_COMPARACAO_MS, false).catch(() => null);
            if (!antes?.completo) { antes = null; semComparacao = 'o outro período não pôde ser lido por completo'; }
        }
    }
    const fmt = (n) => valor(n, a.unidade);
    const nome = nomear(r.grupos, a.agrupar);
    const topo = a.agrupar.length ? r.grupos.slice(0, a.limite) : [];
    const resto = a.agrupar.length ? r.grupos.slice(a.limite) : [];
    const barras = topo.map((g) => ({ nome: nome(g), valor: g.valor }));
    if (resto.length) barras.push({ nome: `Outros (${numero(resto.length)})`, valor: arred(resto.reduce((s, g) => s + g.valor, 0)), outros: true });
    const serie = a.evolucao ? serieNoTempo(r.evolucao, a.evolucao.periodo) : { pontos: [] };
    const varTotal = antes ? variacao(r.total, antes.total) : null;
    const avisos = [
        r.completo ? null : `Resultado PARCIAL: a leitura parou no ${r.parcial}. Use um período ou filtro menor para o total completo.`,
        semComparacao ? `Sem comparação com ${a.rotuloComparacao}: ${semComparacao}.` : null,
        serie.longa ? 'A evolução não foi desenhada: o período é longo demais para essa divisão.' : null,
        serie.semData ? 'Há registros sem data, que contam no total mas não na evolução.' : null,
    ].filter(Boolean);
    const quando = agora.toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
    const grupo = a.rotuloGrupo || 'grupo';
    const porChave = new Map((antes?.grupos ?? []).map((g) => [JSON.stringify(g.chave), g.valor]));
    const pct = (v) => (r.total > 0 && r.grupos.every((g) => g.valor >= 0) ? `${numero((v / r.total) * 100, 1)}%` : '-');
    const linhas = r.grupos.slice(0, MAX_LINHAS_PDF);
    const desenho = {
        marca, titulo: a.titulo, subtitulo: a.subtitulo, unidade: a.unidade, aviso: avisos.join(' ') || null,
        numeros: a.somar.length ? [
            { rotulo: a.rotuloValor, valor: fmt(r.total), nota: antes ? `${varTotal ? `${varTotal} sobre` : 'Em'} ${a.rotuloComparacao}${varTotal ? ` (${fmt(antes.total)})` : `: ${fmt(antes.total)}`}` : null },
            { rotulo: a.rotuloRegistros, valor: numero(r.contagem) },
            { rotulo: 'Média por registro', valor: fmt(arred(r.total / r.contagem)) },
        ] : [{ rotulo: a.rotuloRegistros, valor: numero(r.contagem), nota: antes ? `${varTotal ? `${varTotal} sobre` : 'Em'} ${a.rotuloComparacao}${varTotal ? ` (${numero(antes.total)})` : `: ${numero(antes.total)}`}` : null }],
        tituloBarras: `${a.rotuloValor === 'Total' || !a.somar.length ? 'Ranking' : a.rotuloValor} por ${grupo.toLowerCase()}`, barras: barras.length > 1 ? barras : [],
        tituloLinha: `Evolução por ${{ dia: 'dia', mes: 'mês', ano: 'ano' }[a.evolucao?.periodo] ?? ''}`, evolucao: serie.pontos,
        tabela: a.agrupar.length ? {
            colunas: [{ nome: a.rotuloGrupo || 'Grupo', peso: 3 }, ...(a.somar.length ? [{ nome: a.rotuloRegistros }] : []), { nome: a.somar.length ? a.rotuloValor : a.rotuloRegistros, peso: 1.6 }, { nome: '% do total' },
                ...(antes ? [{ nome: a.rotuloComparacao, peso: 1.6 }, { nome: 'Variação' }] : [])],
            linhas: linhas.map((g) => {
                const v0 = porChave.get(JSON.stringify(g.chave)) ?? 0;
                return [nome(g), ...(a.somar.length ? [numero(g.contagem)] : []), fmt(g.valor), pct(g.valor), ...(antes ? [fmt(v0), variacao(g.valor, v0) ?? '-'] : [])];
            }),
            total: ['Total', ...(a.somar.length ? [numero(r.contagem)] : []), fmt(r.total), pct(r.total), ...(antes ? [fmt(antes.total), varTotal ?? '-'] : [])],
        } : null,
        rodape: [
            a.filtros ? `Filtros informados: ${a.filtros}` : null,
            restrito ? 'Só entram os registros que o usuário desta consulta pode ver no Sankhya.' : null,
            r.grupos.length > linhas.length ? `A tabela do PDF mostra os ${MAX_LINHAS_PDF} primeiros de ${numero(r.grupos.length)}; o total inclui todos.` : null,
            `Fonte: Sankhya, consultado em ${quando}. ${numero(r.lidas)} registros lidos.`,
        ].filter(Boolean),
    };
    const resumo = {
        titulo: a.titulo, completo: r.completo, ...(avisos.length ? { avisos } : {}),
        total: r.total, registros: r.contagem,
        ...(antes ? { comparacao: { periodo: a.rotuloComparacao, total: antes.total, registros: antes.contagem, variacao: varTotal } } : {}),
        ...(a.agrupar.length ? { gruposTotal: r.grupos.length, ranking: barras.map((b) => ({ nome: b.nome, valor: b.valor })) } : {}),
        ...(serie.pontos.length && serie.pontos.length <= 40 ? { evolucao: serie.pontos } : {}),
    };
    return { desenho, resumo };
}
