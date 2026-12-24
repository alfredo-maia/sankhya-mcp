// Formas novas do relatório (colunas, rosca, curva ABC, comparado, empilhado, meta). O que importa:
// as partes somam o total do ERP, forma impossível volta para barras com aviso, e o campo novo passa
// pelas mesmas travas.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { curvaAbc, dividir, montarRelatorio, validarRelatorio } from '../core/relatorio.js';
import { desenharImagem, desenharPdf } from '../core/relatorio-desenho.js';
import { ligacoesCitadas } from '../core/perm-guard.js';
import { checkChannel, compileAllowed } from '../core/channel-guard.js';

const dia = (t) => { const [d, m, a] = t.split('/').map(Number); return Date.UTC(a, m - 1, d); };
const erp = (dados) => ({ pausa: async () => {}, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), loadRecords: async (xml) => {
    const campos = [...xml.matchAll(/<entity path="([^"]*)"><fieldset list="([^"]*)"/g)].flatMap(([, p, l]) => l.split(',').map((c) => (p ? `${p}_${c}` : c)));
    const ps = [...xml.matchAll(/<parameter type="D">([^<]*)</g)].map((m) => dia(m[1])); const rows = dados.filter((r) => dia(r.DTNEG) >= ps[0] && dia(r.DTNEG) < ps[1]);
    return `<serviceResponse status="1"><responseBody><entities total="${rows.length}"><metadata><fields>${campos.map((c) => `<field name="${c}"/>`).join('')}</fields></metadata>${rows.map((r) => `<entity>${campos.map((c, i) => (r[c] == null ? `<f${i}/>` : `<f${i}>${r[c]}</f${i}>`)).join('')}</entity>`).join('')}</entities></responseBody></serviceResponse>`;
} });
const NOMES = ['ANA SOUZA', 'BRUNO LIMA', 'CARLA DIAS', 'DIEGO ALVES', 'ELISA MARIA DE OLIVEIRA CAVALCANTI', 'FABIO REIS', 'GABI', 'HUGO', 'IARA', 'JONAS', 'KATIA', 'LEO'];
const EMP = ['Matriz', 'Filial Norte', 'Filial Sul', 'Loja Centro', 'Loja Shopping', 'E-commerce', 'Atacado'];
const DADOS = []; let n = 0;
for (let m = 5; m <= 11; m++) for (let d = 1; d <= 28; d += 3) NOMES.forEach((nome, i) => { if ((d + i + m) % 4 === 0) return; n++;
    DADOS.push({ NUNOTA: n, DTNEG: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/2026`, CODVEND: i + 1, Vendedor_APELIDO: nome, CODEMP: (i + d) % 7 + 1, Empresa_NOMEFANTASIA: EMP[(i * i + d) % 7], VLRNOTA: Math.round((9000 / (i + 1) ** 1.3 + (n % 13) * 37 + m * 40) * 100) / 100 }); });
const D = (a, b) => [{ type: 'D', value: a }, { type: 'D', value: b }];
const BASE = { titulo: 'Vendas por vendedor', subtitulo: 'Novembro de 2026', rootEntity: 'CabecalhoNota', criteriaExpression: 'this.DTNEG >= ? AND this.DTNEG < ?', parameters: D('01/11/2026', '01/12/2026'),
    agruparPor: ['CODVEND', 'Vendedor.APELIDO'], somar: ['VLRNOTA'], rotuloGrupo: 'Vendedor', rotuloValor: 'Total vendido', rotuloRegistros: 'Notas', filtros: 'dados fictícios' };
const OUT = { parametrosComparacao: D('01/10/2026', '01/11/2026'), rotuloComparacao: 'Outubro de 2026' };
const TEMPO = { agruparPor: [], evolucaoPor: 'DTNEG:mes', evolucao: 'colunas', titulo: 'Vendas por mês', subtitulo: 'Maio a novembro de 2026', parameters: D('01/05/2026', '01/12/2026') };
const gerar = async (x, dados = DADOS) => { const a = validarRelatorio({ ...BASE, ...x }); assert.equal(a.erro, undefined, a.erro); return montarRelatorio(a, erp(dados), { marca: { nome: 'Empresa Exemplo', cor: '#257de0' } }); };
const soma = (xs) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

// 1) validação
const erro = (x) => validarRelatorio({ ...BASE, ...x }).erro;
assert.match(erro({ ranking: 'radar' }), /ranking/); assert.match(erro({ ranking: 'rosca', agruparPor: [] }), /agruparPor/);
assert.match(erro({ ranking: 'comparado' }), /parametrosComparacao/); assert.match(erro({ empilharPor: 'Parceiro.CGC_CPF' }), /dado pessoal/);
assert.match(erro({ empilharPor: 'CODEMP', ranking: 'rosca' }), /não combina/); assert.match(erro({ empilharPor: 'CODEMP', agruparPor: [] }), /informe um dos dois/);
for (const meta of [0, -1, '100', NaN]) assert.match(erro({ meta }), /meta/);

// 2) travas: a ligação do empilharPor é conferida como as outras; o texto da meta não é filtro
assert.deepEqual(ligacoesCitadas({ empilharPor: 'Empresa.NOMEFANTASIA' }), ['Empresa']);
assert.equal(checkChannel('mge_relatorio_gerar', { ranking: 'abc', rotuloMeta: 'update; meta' }, compileAllowed(['mge_relatorio_gerar'])), null);
assert.match(checkChannel('mge_relatorio_gerar', { empilharPor: '(select 1)' }, compileAllowed(['mge_relatorio_gerar'])), /RECUSADO/);

// 3) curva ABC: cortes em 80% e 95%; quem cruza o corte fica na classe de cima
{
    const g = (...v) => v.map((valor) => ({ valor })); const c = (v) => curvaAbc(g(...v), soma(v)).itens.map((i) => i.classe).join('');
    assert.equal(c([50, 30, 10, 5, 5]), 'AABBC'); assert.equal(c([100]), 'A'); assert.equal(c([90, 6, 4]), 'ABC');
    const { resumo: r, desenho: d } = await gerar({ ranking: 'abc' });
    assert.equal(soma(r.abc.map((x) => x.valor)), r.total); assert.equal(r.abc.reduce((s, x) => s + x.itens, 0), 12);
    assert.deepEqual(d.tabela.colunas.map((x) => x.nome).slice(-2), ['Acumulado', 'Classe']); assert.equal(d.tabela.linhas.at(-1).at(-2), '100,0%');
}
// 4) divisão: cada barra e o total fecham, inclusive "Outros" dos dois lados
for (const x of [{ empilharPor: 'Empresa.NOMEFANTASIA', limite: 5 }, { empilharPor: 'Empresa.NOMEFANTASIA', ranking: 'colunas' }]) {
    const { desenho: d, resumo: r } = await gerar(x); assert.equal(d.series.length, 5); assert.equal(d.series.at(-1), 'Outros (3)');
    for (const b of d.itensForma ?? d.barras) assert.equal(soma(b.partes), b.valor, b.nome);
    assert.equal(soma(r.divisao.map((s) => s.valor)), r.total); for (const l of d.tabela.linhas) assert.equal(l.length, d.tabela.colunas.length);
    assert.ok(!JSON.stringify(d.itensForma ?? []).includes('chaves'));
}
{
    const { desenho: d, resumo: r } = await gerar({ ...TEMPO, empilharPor: 'Empresa.NOMEFANTASIA' }); assert.equal(d.evolucao.length, 7);
    for (const p of d.evolucao) assert.equal(soma(p.partes), Math.round(p.valor * 100) / 100, p.rotulo); assert.equal(soma(r.divisao.map((s) => s.valor)), r.total);
    assert.deepEqual(Object.keys(r.evolucao[0]), ['rotulo', 'valor']);
    const dv = dividir([{ chave: ['x', 'a'], valor: 1 }, { chave: ['x', 'b'], valor: 2 }]); assert.deepEqual(dv.partesDe(['nao-existe']), [0, 0]);
}
// 5) comparado: quem só vendeu no outro período é dito, não some
{
    const so = [...DADOS, { NUNOTA: 9999, DTNEG: '05/10/2026', CODVEND: 99, Vendedor_APELIDO: 'SAIU', CODEMP: 1, Empresa_NOMEFANTASIA: 'Matriz', VLRNOTA: 777 }];
    const { desenho: d, resumo: r } = await gerar({ ranking: 'comparado', limite: 5, ...OUT }, so);
    assert.equal(soma([...d.barras.map((b) => b.antes), 777]), r.comparacao.total); assert.match(d.aviso, /R\$ 777,00 são de quem não aparece/);
}
// 6) forma impossível volta para barras e diz por quê
{
    const neg = DADOS.map((x) => (x.CODVEND === 3 ? { ...x, VLRNOTA: -500 } : x));
    for (const ranking of ['rosca', 'abc']) { const { desenho: d } = await gerar({ ranking }, neg); assert.equal(d.forma, 'barras'); assert.match(d.aviso, /negativos/); }
    const { desenho: d } = await gerar({ empilharPor: 'CODEMP' }, neg); assert.equal(d.series, null); assert.match(d.aviso, /divisão por cor/);
    const l = await gerar({ ...TEMPO, evolucaoPor: 'DTNEG:dia' }); assert.equal(l.desenho.formaEvolucao, 'linha'); assert.match(l.desenho.aviso, /pontos demais/);
}
// 7) meta: atingida, longe e no resumo
{
    const { resumo: r } = await gerar({ meta: 1e6, rotuloMeta: 'Meta de novembro' }); assert.equal(r.meta.falta, soma([1e6, -r.total]));
    assert.equal((await gerar({ meta: 10 })).resumo.meta.falta, 0);
}
// 8) tudo desenha, em imagem e PDF, inclusive casos-limite
{
    const casos = { colunas: { ranking: 'colunas' }, rosca: { ranking: 'rosca', meta: 250000, rotuloMeta: 'Meta de novembro' }, abc: { ranking: 'abc' }, comparado: { ranking: 'comparado', ...OUT, limite: 7 }, empilhado: { empilharPor: 'Empresa.NOMEFANTASIA', limite: 7 },
        meses: { ...TEMPO, empilharPor: 'Empresa.NOMEFANTASIA' }, mesesSimples: { ...TEMPO, meta: 100000 } };
    for (const [k, x] of Object.entries(casos)) {
        const { desenho } = await gerar(x); const img = desenharImagem(desenho); assert.equal(img.subarray(1, 4).toString(), 'PNG');
        const pdf = await desenharPdf(desenho); assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
        if (process.env.SAIDA) { writeFileSync(`${process.env.SAIDA}/${k}.png`, img); if (k === 'empilhado') writeFileSync(`${process.env.SAIDA}/${k}.pdf`, pdf); }
    }
    const um = DADOS.filter((x) => x.CODVEND === 1); const neg = DADOS.map((x) => ({ ...x, VLRNOTA: -5 })); const zero = DADOS.map((x) => ({ ...x, VLRNOTA: 0 }));
    for (const dados of [um, neg, zero]) for (const x of Object.values(casos)) { const { desenho } = await gerar(x, dados); const s = desenharImagem(desenho); assert.ok(s.length > 1000); await desenharPdf(desenho); }
}
// 9) Excel: números de verdade, todos os grupos, total igual ao do ERP em todas as formas
{
    const { gerarXlsx } = await import('../core/xlsx.js'); const { lerXlsx } = await import('../whatsapp/src/planilha.js');
    for (const x of [{}, { ranking: 'abc', limite: 3 }, { ranking: 'comparado', ...OUT }, { empilharPor: 'Empresa.NOMEFANTASIA' }, { ...TEMPO, empilharPor: 'Empresa.NOMEFANTASIA' }, { somar: [] }]) {
        const { planilha, resumo } = await gerar({ ...x, formato: 'excel' }); const lidas = lerXlsx(gerarXlsx(planilha)); const d = lidas.find((l) => l.nome !== 'Resumo');
        const col = d.linhas[0].indexOf(x.somar ? 'Notas' : 'Total vendido'); assert.equal(soma(d.linhas.slice(1, -1).map((l) => l[col])), resumo.total); assert.equal(d.linhas.at(-1)[col], resumo.total);
        if (d.nome === 'Dados') assert.equal(d.linhas.length, 14, 'os 12 grupos, sem Outros');
        if (process.env.SAIDA && x.ranking === 'abc') writeFileSync(`${process.env.SAIDA}/relatorio.xlsx`, gerarXlsx(planilha));
    }
    assert.equal((await gerar({})).planilha, null);
}
console.log('relatorio-formas: ok');
