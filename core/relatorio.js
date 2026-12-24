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
const MAX_LINHAS_EXCEL = 20000;
const MAX_COLUNAS_TEMPO = 31; // mais que isso não cabe legível: volta para linha
const MAX_COLUNAS = 8;
const MAX_SERIES = 4;
const MAX_FATIAS = 5;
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
    if (!['imagem', 'pdf', 'ambos', 'excel'].includes(formato)) return e('formato deve ser "imagem", "pdf", "ambos" ou "excel".');
    if (args.unidade !== undefined && !['reais', 'numero'].includes(args.unidade)) return e('unidade deve ser "reais" ou "numero".');
    const outros = args.parametrosComparacao;
    if (outros !== undefined && (!Array.isArray(outros) || outros.length !== a.parameters.length || !outros.length)) {
        return e('parametrosComparacao deve ter a mesma quantidade de itens de parameters, na mesma ordem, com as datas do outro período.');
    }
    if (outros && !textoCurto(args.rotuloComparacao, 40)) return e('Informe rotuloComparacao (ex.: "outubro de 2026").');
    const ranking = args.ranking ?? 'barras';
    if (!['barras', 'colunas', 'rosca', 'abc', 'comparado'].includes(ranking)) return e('ranking deve ser "barras", "colunas", "rosca", "abc" ou "comparado".');
    if (ranking !== 'barras' && !a.agrupar.length) return e(`ranking "${ranking}" precisa de agruparPor.`);
    if (ranking === 'comparado' && !outros) return e('ranking "comparado" precisa de parametrosComparacao e rotuloComparacao.');
    const formaEvolucao = args.evolucao ?? 'linha';
    if (!['linha', 'colunas'].includes(formaEvolucao)) return e('evolucao deve ser "linha" ou "colunas".');
    const empilhar = args.empilharPor ? lerCampo(args.empilharPor) : null;
    if (args.empilharPor && (!empilhar || empilhar.periodo)) return e('empilharPor deve ser um campo só (ex.: CODEMP ou Empresa.NOMEFANTASIA).');
    if (empilhar && isPersonalField(empilhar.campo)) return e(`O relatório não pode mostrar dado pessoal (${empilhar.campo}). Use o código ou o nome.`);
    if (empilhar && !a.agrupar.length && !evolucao) return e('empilharPor divide as barras do ranking (agruparPor) ou as colunas da evolução (evolucaoPor): informe um dos dois.');
    if (empilhar && !['barras', 'colunas'].includes(ranking)) return e(`empilharPor não combina com ranking "${ranking}": use "barras" ou "colunas".`);
    const meta = args.meta === undefined || args.meta === null ? null : args.meta;
    if (meta !== null && !(typeof meta === 'number' && Number.isFinite(meta) && meta > 0)) return e('meta deve ser um número maior que zero, dito pela pessoa.');
    return {
        ranking, formaEvolucao: empilhar && !a.agrupar.length ? 'colunas' : formaEvolucao, empilhar, meta, rotuloMeta: textoCurto(args.rotuloMeta, 30) || 'Meta', rotuloEmpilhar: textoCurto(args.rotuloEmpilhar, 30),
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
export function serieNoTempo(grupos, periodo, comChave = false) {
    const m = new Map(); const chaves = new Map(); let semData = 0;
    for (const g of grupos) { const p = posicao(g.chave, periodo); if (p === null) semData++; else { m.set(p, g.valor); chaves.set(p, g.chave); } }
    if (!m.size) return { pontos: [], semData };
    const ks = [...m.keys()]; const de = Math.min(...ks); const ate = Math.max(...ks);
    if (ate - de + 1 > MAX_PONTOS) return { pontos: [], semData, longa: true };
    const pontos = [];
    for (let p = de; p <= ate; p++) pontos.push({ rotulo: rotuloDe(p, periodo), valor: m.get(p) ?? 0, ...(comChave ? { chave: chaves.get(p) ?? '' } : {}) });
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
    const eixo = a.agrupar.length ? a.agrupar : [a.evolucao]; // onde a divisão entra
    const pilha = comEvolucao && a.empilhar ? criarResumo([...eixo, a.empilhar], a.somar) : null;
    const campos = [...a.agrupar, ...a.somar, ...(tempo ? [a.evolucao] : []), ...(pilha ? [a.empilhar] : [])];
    const r = await percorrer({ ...a, parameters, campos, prazoMs }, io, (linhas) => { geral.add(linhas); tempo?.add(linhas); pilha?.add(linhas); });
    const val = (g) => (a.somar.length ? g.soma[a.somar[0].spec] : g.contagem);
    const arrumar = (res) => res.grupos.map((g) => ({ chave: Object.values(g.grupo), contagem: g.contagem, valor: val(g) }));
    const g = geral.resultado(a.ordem, Infinity);
    return { ...r, total: val(g.totais), contagem: g.totais.contagem, grupos: arrumar(g), pilha: pilha ? arrumar(pilha.resultado(a.ordem, Infinity)) : [],
        evolucao: tempo ? arrumar(tempo.resultado(a.ordem, Infinity)).map((x) => ({ chave: x.chave[0], valor: x.valor })) : [] };
}

/** Séries da divisão: as maiores e "Outros"; partesDe(chave) devolve o valor de cada série, na ordem. */
export function dividir(pilha) {
    const tot = new Map(); const por = new Map();
    for (const g of pilha) {
        const serie = g.chave.at(-1); const k = JSON.stringify(g.chave.slice(0, -1));
        tot.set(serie, (tot.get(serie) ?? 0) + g.valor);
        if (!por.has(k)) por.set(k, new Map());
        por.get(k).set(serie, g.valor);
    }
    const ordem = [...tot].sort((x, y) => y[1] - x[1] || String(x[0]).localeCompare(String(y[0]))).map(([s]) => s);
    const fixas = ordem.length > MAX_SERIES + 1 ? ordem.slice(0, MAX_SERIES) : ordem; const resto = ordem.slice(fixas.length);
    const soma = (m, ss) => arred(ss.reduce((s, x) => s + (m?.get(x) ?? 0), 0));
    const nomes = fixas.map((s) => (s === '(vazio)' ? 'Não informado' : maskPatterns(s)));
    return {
        nomes: resto.length ? [...nomes, `Outros (${numero(resto.length)})`] : nomes, comOutros: resto.length > 0,
        negativa: pilha.some((g) => g.valor < 0),
        partesDe: (...chaves) => { const ms = chaves.map((c) => por.get(JSON.stringify(c))); const v = (ss) => arred(ms.reduce((s, m) => s + soma(m, ss), 0)); return [...fixas.map((s) => v([s])), ...(resto.length ? [v(resto)] : [])]; },
    };
}

/** Curva ABC: A até 80% do acumulado, B até 95%, C o resto. O item que cruza o corte fica na classe de cima. */
export function curvaAbc(grupos, total) {
    let acum = 0;
    const itens = grupos.map((g) => { const antes = acum / total; acum += g.valor; return { valor: g.valor, acumulado: (acum / total) * 100, classe: antes < 0.8 - 1e-9 ? 'A' : antes < 0.95 - 1e-9 ? 'B' : 'C' }; });
    const classes = ['A', 'B', 'C'].map((classe) => { const do_ = itens.filter((i) => i.classe === classe); const valor = arred(do_.reduce((s, i) => s + i.valor, 0)); return { classe, itens: do_.length, valor, parte: (valor / total) * 100 }; });
    return { itens, classes };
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
    const serie = a.evolucao ? serieNoTempo(r.evolucao, a.evolucao.periodo, Boolean(a.empilhar && !a.agrupar.length)) : { pontos: [] };
    // forma pedida que os dados não permitem volta para a simples, com o motivo escrito
    let forma = a.ranking; let trocada = null; let divisao = null;
    const semNegativo = r.total > 0 && r.grupos.every((g) => g.valor >= 0);
    if ((forma === 'rosca' || forma === 'abc') && !semNegativo) { trocada = `${forma === 'rosca' ? 'A rosca' : 'A curva ABC'} não aceita valores negativos ou total zero: saiu em barras.`; forma = 'barras'; }
    if (forma === 'comparado' && !antes) forma = 'barras';
    if (a.empilhar) {
        divisao = dividir(r.pilha);
        if (divisao.negativa) { trocada = 'A divisão por cor não foi desenhada: há valores negativos.'; divisao = null; }
    }
    let formaEvolucao = a.formaEvolucao;
    if (formaEvolucao === 'colunas' && serie.pontos.length > MAX_COLUNAS_TEMPO) { formaEvolucao = 'linha'; trocada = `${trocada ? `${trocada} ` : ''}São pontos demais para colunas: a evolução saiu em linha.`; if (!a.agrupar.length) divisao = null; }
    const juntar = (max) => { // maiores + Outros, para as formas com poucas marcas
        const cabe = r.grupos.length <= max + 1 ? r.grupos : r.grupos.slice(0, max); const fora = r.grupos.slice(cabe.length);
        return [...cabe.map((g) => ({ nome: nome(g), valor: g.valor, chaves: [g.chave] })), ...(fora.length ? [{ nome: `Outros (${numero(fora.length)})`, valor: arred(fora.reduce((s, g) => s + g.valor, 0)), outros: true, chaves: fora.map((g) => g.chave) }] : [])];
    };
    const abc = forma === 'abc' ? curvaAbc(r.grupos, r.total) : null;
    const itensForma = forma === 'colunas' ? juntar(MAX_COLUNAS - 1) : forma === 'rosca' ? juntar(MAX_FATIAS) : null;
    if (divisao && a.agrupar.length) {
        const alvo = itensForma ?? barras; const restoChaves = resto.map((g) => g.chave);
        alvo.forEach((b, i) => { b.partes = divisao.partesDe(...(b.chaves ?? (b.outros ? restoChaves : [topo[i].chave]))); });
    }
    if (divisao && !a.agrupar.length) for (const p of serie.pontos) p.partes = divisao.partesDe([p.chave]);
    if (abc) topo.forEach((g, i) => { barras[i].classe = abc.itens[i].classe; barras[i].acumulado = abc.itens[i].acumulado; });
    const varTotal = antes ? variacao(r.total, antes.total) : null;
    const avisos = [
        r.completo ? null : `Resultado PARCIAL: a leitura parou no ${r.parcial}. Use um período ou filtro menor para o total completo.`,
        trocada,
        semComparacao ? `Sem comparação com ${a.rotuloComparacao}: ${semComparacao}.` : null,
        serie.longa ? 'A evolução não foi desenhada: o período é longo demais para essa divisão.' : null,
        serie.semData ? 'Há registros sem data, que contam no total mas não na evolução.' : null,
    ].filter(Boolean);
    const quando = agora.toLocaleString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
    const grupo = a.rotuloGrupo || 'grupo';
    const porChave = new Map((antes?.grupos ?? []).map((g) => [JSON.stringify(g.chave), g.valor]));
    const pct = (v) => (r.total > 0 && r.grupos.every((g) => g.valor >= 0) ? `${numero((v / r.total) * 100, 1)}%` : '-');
    const linhas = r.grupos.slice(0, MAX_LINHAS_PDF);
    if (forma === 'comparado') {
        const usadas = topo.reduce((s, g) => s + (porChave.get(JSON.stringify(g.chave)) ?? 0), 0);
        barras.forEach((b, i) => { b.antes = b.outros ? null : porChave.get(JSON.stringify(topo[i].chave)) ?? 0; });
        const o = barras.find((b) => b.outros); if (o) o.antes = arred(resto.reduce((s, g) => s + (porChave.get(JSON.stringify(g.chave)) ?? 0), 0));
        const fora = arred(antes.total - usadas - (o?.antes ?? 0));
        if (Math.abs(fora) >= 0.01) avisos.push(`Em ${a.rotuloComparacao}, ${fmt(fora)} são de quem não aparece neste período.`);
    }
    const series = divisao ? divisao.nomes : null;
    const desenho = {
        marca, titulo: a.titulo, subtitulo: a.subtitulo, unidade: a.unidade, forma, formaEvolucao, series, seriesOutros: divisao?.comOutros === true, rotuloSeries: a.rotuloEmpilhar || null,
        itensForma: itensForma?.length > 1 ? itensForma.map(({ chaves, ...i }) => i) : null, abc: abc?.classes ?? null, nomeGrupo: grupo.toLowerCase(),
        periodos: forma === 'comparado' ? [a.subtitulo || 'Este período', a.rotuloComparacao] : null,
        meta: a.meta ? { rotulo: a.rotuloMeta, valor: a.meta, parte: (r.total / a.meta) * 100 } : null, aviso: avisos.join(' ') || null,
        numeros: a.somar.length ? [
            { rotulo: a.rotuloValor, valor: fmt(r.total), nota: antes ? `${varTotal ? `${varTotal} sobre` : 'Em'} ${a.rotuloComparacao}${varTotal ? ` (${fmt(antes.total)})` : `: ${fmt(antes.total)}`}` : null },
            { rotulo: a.rotuloRegistros, valor: numero(r.contagem) },
            { rotulo: 'Média por registro', valor: fmt(arred(r.total / r.contagem)) },
        ] : [{ rotulo: a.rotuloRegistros, valor: numero(r.contagem), nota: antes ? `${varTotal ? `${varTotal} sobre` : 'Em'} ${a.rotuloComparacao}${varTotal ? ` (${numero(antes.total)})` : `: ${numero(antes.total)}`}` : null }],
        tituloBarras: `${a.rotuloValor === 'Total' || !a.somar.length ? 'Ranking' : a.rotuloValor} por ${grupo.toLowerCase()}`, barras: barras.length > 1 ? barras : [],
        tituloLinha: `Evolução por ${{ dia: 'dia', mes: 'mês', ano: 'ano' }[a.evolucao?.periodo] ?? ''}`, evolucao: serie.pontos,
        tabela: a.agrupar.length && (divisao || abc) ? {
            colunas: [{ nome: a.rotuloGrupo || 'Grupo', peso: 2.4 }, ...(divisao ? series.map((s) => ({ nome: s, peso: 1.4 })) : []), { nome: a.somar.length ? a.rotuloValor : a.rotuloRegistros, peso: 1.6 }, ...(abc ? [{ nome: '% do total' }, { nome: 'Acumulado' }, { nome: 'Classe', peso: 0.8 }] : [])],
            linhas: linhas.map((g, i) => [nome(g), ...(divisao ? divisao.partesDe(g.chave).map(fmt) : []), fmt(g.valor), ...(abc ? [pct(g.valor), `${numero(abc.itens[i].acumulado, 1)}%`, abc.itens[i].classe] : [])]),
            total: ['Total', ...(divisao ? divisao.partesDe(...r.grupos.map((g) => g.chave)).map(fmt) : []), fmt(r.total), ...(abc ? [pct(r.total), '', ''] : [])],
        } : a.agrupar.length ? {
            colunas: [{ nome: a.rotuloGrupo || 'Grupo', peso: 3 }, ...(a.somar.length ? [{ nome: a.rotuloRegistros }] : []), { nome: a.somar.length ? a.rotuloValor : a.rotuloRegistros, peso: 1.6 }, { nome: '% do total' },
                ...(antes ? [{ nome: a.rotuloComparacao, peso: 1.6 }, { nome: 'Variação' }] : [])],
            linhas: linhas.map((g) => {
                const v0 = porChave.get(JSON.stringify(g.chave)) ?? 0;
                return [nome(g), ...(a.somar.length ? [numero(g.contagem)] : []), fmt(g.valor), pct(g.valor), ...(antes ? [fmt(v0), variacao(g.valor, v0) ?? '-'] : [])];
            }),
            total: ['Total', ...(a.somar.length ? [numero(r.contagem)] : []), fmt(r.total), pct(r.total), ...(antes ? [fmt(antes.total), varTotal ?? '-'] : [])],
        } : null,
        rodape: [
            a.meta ? `${a.rotuloMeta} informada na conversa: ${fmt(a.meta)}.` : null,
            a.filtros ? `Filtros informados: ${a.filtros}` : null,
            restrito ? 'Só entram os registros que o usuário desta consulta pode ver no Sankhya.' : null,
            a.formato !== 'excel' && r.grupos.length > linhas.length ? `A tabela do PDF mostra os ${MAX_LINHAS_PDF} primeiros de ${numero(r.grupos.length)}; o total inclui todos.` : null,
            `Fonte: Sankhya, consultado em ${quando}. ${numero(r.lidas)} registros lidos.`,
        ].filter(Boolean),
    };
    /** As mesmas contas em abas, com números de verdade (não texto formatado) e todos os grupos. */
    function planilhaDe() {
        const tipo = !a.somar.length ? 'inteiro' : a.unidade === 'reais' ? 'reais' : 'numero'; const rotulo = a.somar.length ? a.rotuloValor : a.rotuloRegistros;
        const parte = (v) => (semNegativo ? v / r.total : null); const comCodigo = a.agrupar.length === 2; const todos = r.grupos.slice(0, MAX_LINHAS_EXCEL);
        const cortado = r.grupos.length > todos.length;
        const abas = [{ nome: 'Resumo', colunas: [{ nome: 'Item', tipo: 'texto' }, { nome: 'Valor', tipo }], linhas: [
            ['Relatório', a.titulo], ...(a.subtitulo ? [['Período', a.subtitulo]] : []), ...(a.somar.length ? [[rotulo, r.total]] : []), [a.rotuloRegistros, numero(r.contagem)],
            ...(antes ? [[a.rotuloComparacao, antes.total], ['Variação', varTotal ?? 'sem base']] : []), ...(a.meta ? [[a.rotuloMeta, a.meta]] : []),
            ...avisos.map((t) => ['Aviso', t]), ...(cortado ? [['Aviso', `A aba Dados traz as ${numero(todos.length)} maiores linhas de ${numero(r.grupos.length)}.`]] : []), ...rodape.map((t) => ['Observação', t])] }];
        if (a.agrupar.length) abas.push({ nome: 'Dados',
            colunas: [...(comCodigo ? [{ nome: 'Código', tipo: 'texto' }] : []), { nome: a.rotuloGrupo || 'Grupo', tipo: 'texto' }, ...(divisao ? series.map((s) => ({ nome: s, tipo })) : []), { nome: rotulo, tipo }, ...(a.somar.length ? [{ nome: a.rotuloRegistros, tipo: 'inteiro' }] : []),
                ...(antes ? [{ nome: a.rotuloComparacao, tipo }] : []), ...(semNegativo ? [{ nome: '% do total', tipo: 'pct' }] : []), ...(abc ? [{ nome: 'Acumulado', tipo: 'pct' }, { nome: 'Classe', tipo: 'texto' }] : [])],
            linhas: todos.map((g, i) => [...(comCodigo ? [g.chave[0] === '(vazio)' ? '' : maskPatterns(g.chave[0])] : []), nome(g), ...(divisao ? divisao.partesDe(g.chave) : []), g.valor, ...(a.somar.length ? [g.contagem] : []),
                ...(antes ? [porChave.get(JSON.stringify(g.chave)) ?? 0] : []), ...(semNegativo ? [parte(g.valor)] : []), ...(abc ? [abc.itens[i].acumulado / 100, abc.itens[i].classe] : [])]),
        });
        if (serie.pontos.length) abas.push({ nome: 'Evolução', colunas: [{ nome: 'Período', tipo: 'texto' }, ...(divisao && !a.agrupar.length ? series.map((s) => ({ nome: s, tipo })) : []), { nome: rotulo, tipo }],
            linhas: serie.pontos.map((p) => [p.rotulo, ...(divisao && !a.agrupar.length ? p.partes : []), p.valor]) });
        for (const t of abas.slice(1)) t.total = t.colunas.map((c, i) => (i === (t.nome === 'Dados' && comCodigo ? 1 : 0) ? 'Total' : c.tipo === 'texto' || c.tipo === 'pct' ? null : arred(t.linhas.reduce((s, l) => s + l[i], 0))));
        return abas;
    }
    const rodape = desenho.rodape ?? [];
    const resumo = {
        titulo: a.titulo, completo: r.completo, ...(avisos.length ? { avisos } : {}),
        total: r.total, registros: r.contagem,
        ...(antes ? { comparacao: { periodo: a.rotuloComparacao, total: antes.total, registros: antes.contagem, variacao: varTotal } } : {}),
        ...(a.agrupar.length ? { gruposTotal: r.grupos.length, ranking: barras.map((b) => ({ nome: b.nome, valor: b.valor })) } : {}),
        ...(serie.pontos.length && serie.pontos.length <= 40 ? { evolucao: serie.pontos.map((p) => ({ rotulo: p.rotulo, valor: p.valor })) } : {}),
        ...(divisao ? { divisao: series.map((s, i) => ({ nome: s, valor: divisao.partesDe(...(a.agrupar.length ? r.grupos.map((g) => g.chave) : serie.pontos.map((p) => [p.chave])))[i] })) } : {}),
        ...(abc ? { abc: abc.classes.map((c) => ({ ...c, parte: `${numero(c.parte, 1)}%` })) } : {}),
        ...(a.meta ? { meta: { valor: a.meta, atingido: `${numero((r.total / a.meta) * 100, 1)}%`, falta: arred(Math.max(0, a.meta - r.total)) } } : {}),
    };
    return { desenho, resumo, planilha: a.formato === 'excel' ? planilhaDe() : null };
}
