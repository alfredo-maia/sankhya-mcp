// Relatório em imagem e PDF (mge_relatorio_gerar): os números saem da leitura do ERP, somam com o
// total, e as travas do gateway tratam a ferramenta como o mge_crud_resumir.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { montarRelatorio, serieNoTempo, validarRelatorio } from '../core/relatorio.js';
import { caber, corDaMarca, desenharImagem, desenharPdf, logoValida, valor, variacao } from '../core/relatorio-desenho.js';
import { checkChannel, compileAllowed } from '../core/channel-guard.js';
import { checkBlocked, compileBlocked } from '../core/table-guard.js';
import { filtravel } from '../core/central-aplicar.js';
import { observavel } from '../core/central-certificacao-observar.js';
import { READ_TOOLS } from '../core/tool-policy.js';
import { callOptionsFor } from '../core/tool-timeouts.js';

// ERP falso: filtra pelos dois parâmetros de data (this.DTNEG >= ? AND this.DTNEG < ?)
const dia = (t) => { const [d, m, a] = t.split('/').map(Number); return Date.UTC(a, m - 1, d); };
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function erp(dados, { corte = null } = {}) {
    const xmls = [];
    return { xmls, pausa: async () => {}, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), loadRecords: async (xml) => {
        xmls.push(xml);
        const campos = [...xml.matchAll(/<entity path="([^"]*)"><fieldset list="([^"]*)"/g)].flatMap(([, p, l]) => l.split(',').map((c) => (p ? `${p}_${c}` : c)));
        const ps = [...xml.matchAll(/<parameter type="D">([^<]*)</g)].map((m) => dia(m[1]));
        let rows = ps.length ? dados.filter((r) => dia(r.DTNEG) >= ps[0] && dia(r.DTNEG) < ps[1]) : dados;
        const cortou = corte && rows.length > corte; if (cortou) rows = rows.slice(0, corte);
        return `<serviceResponse status="1"><responseBody><entities total="${rows.length}"${cortou ? ` limitedResultSize="${corte}"` : ''}><metadata><fields>${campos.map((c) => `<field name="${c}"/>`).join('')}</fields></metadata>${rows.map((r) => `<entity>${campos.map((c, i) => (r[c] == null ? `<f${i}/>` : `<f${i}>${esc(r[c])}</f${i}>`)).join('')}</entity>`).join('')}</entities></responseBody></serviceResponse>`;
    } };
}
const nota = (n, d, cod, nome, v) => ({ NUNOTA: n, DTNEG: d, CODVEND: cod, Vendedor_APELIDO: nome, VLRNOTA: v });
const DADOS = [
    nota(1, '01/11/2026', 1, 'ANA', 100.1), nota(2, '03/11/2026', 1, 'ANA', 200.2), nota(3, '03/11/2026', 2, 'BIA & CIA', 50),
    nota(4, '05/11/2026', 3, 'JOÃO', 30), nota(5, '05/11/2026', 4, 'JOÃO', 20), nota(6, '05/11/2026', 17, null, -10),
    nota(7, '02/10/2026', 1, 'ANA', 150), nota(8, '02/10/2026', 2, 'BIA & CIA', 50),
];
const D = (a, b) => [{ type: 'D', value: a }, { type: 'D', value: b }];
const BASE = { titulo: 'Vendas por vendedor', rootEntity: 'CabecalhoNota', criteriaExpression: 'this.DTNEG >= ? AND this.DTNEG < ?', parameters: D('01/11/2026', '01/12/2026'),
    agruparPor: ['CODVEND', 'Vendedor.APELIDO'], somar: ['VLRNOTA'], evolucaoPor: 'DTNEG:dia', rotuloGrupo: 'Vendedor' };
const gerar = (args, dados = DADOS, op) => { const a = validarRelatorio(args); assert.equal(a.erro, undefined, a.erro); return montarRelatorio(a, erp(dados, op), { agora: new Date('2026-12-24T17:40:00Z') }); };

// 1) validação
const erro = (x) => validarRelatorio({ ...BASE, ...x }).erro;
assert.match(erro({ titulo: ' ' }), /titulo/);
assert.match(erro({ agruparPor: ['Parceiro.CGC_CPF'] }), /dado pessoal/);
// campo de ligação sem "_" no nome também é recusado: agrupar, somar e dividir
assert.match(erro({ agruparPor: ['Parceiro.TELEFONE'] }), /dado pessoal/);
assert.match(erro({ agruparPor: ['CODPARC'], somar: ['Funcionario.SALARIO'] }), /dado pessoal/);
assert.match(erro({ agruparPor: ['CODPARC'], empilharPor: 'Parceiro.CEP' }), /dado pessoal/);
assert.match(erro({ somar: ['VLRNOTA', 'VLRFRETE'] }), /um campo só/);
assert.match(erro({ evolucaoPor: 'DTNEG' }), /evolucaoPor/);
assert.match(erro({ evolucaoPor: 'Cabecalho.DTNEG:mes' }), /própria entidade/, 'ligação aqui passaria sem a conferência de tela');
assert.match(erro({ parametrosComparacao: D('01/10/2026', '01/11/2026').slice(1), rotuloComparacao: 'x' }), /mesma quantidade/);
assert.match(erro({ formato: 'html' }), /formato/);
assert.equal(validarRelatorio({ ...BASE, titulo: '🏆 Vendas de ana@x.com' }).titulo, 'Vendas de [protegido]');

// 2) números: iguais aos do ERP, ranking + Outros = total, dia sem venda vira zero
{
    const { desenho: d, resumo: r } = await gerar({ ...BASE, limite: 2, parametrosComparacao: D('01/10/2026', '01/11/2026'), rotuloComparacao: 'outubro de 2026' });
    assert.equal(r.total, 390.3); assert.equal(r.registros, 6); assert.equal(r.completo, true);
    assert.deepEqual(r.ranking, [{ nome: 'ANA', valor: 300.3 }, { nome: 'BIA & CIA', valor: 50 }, { nome: 'Outros (3)', valor: 40 }]);
    assert.equal(Math.round(r.ranking.reduce((s, x) => s + x.valor, 0) * 100) / 100, r.total);
    assert.deepEqual(r.evolucao, [['01/11', 100.1], ['02/11', 0], ['03/11', 250.2], ['04/11', 0], ['05/11', 40]].map(([rotulo, v]) => ({ rotulo, valor: v })));
    assert.deepEqual(r.comparacao, { periodo: 'outubro de 2026', total: 200, registros: 2, variacao: '+95,2%' });
    assert.equal(d.numeros[0].valor, 'R$ 390,30'); assert.match(d.numeros[0].nota, /\+95,2% sobre outubro de 2026 \(R\$ 200,00\)/);
    assert.deepEqual(d.tabela.linhas.map((l) => l[0]), ['ANA', 'BIA & CIA', 'JOÃO (3)', 'JOÃO (4)', 'Código 17'], 'homônimo e nome vazio mostram o código');
    assert.equal(d.tabela.linhas[0].at(-1), '+100,2%');
    assert.match(d.rodape.at(-1), /24\/12\/2026 às 14:40\. 6 registros lidos/);
}
// 3) parcial aparece escrito e não vira comparação
{
    const muitos = Array.from({ length: 30 }, (_, i) => nota(i + 1, '01/11/2026', 1, 'ANA', 1));
    const { desenho: d, resumo: r } = await gerar({ ...BASE, maxRegistros: 10, parametrosComparacao: D('01/10/2026', '01/11/2026'), rotuloComparacao: 'outubro' }, muitos, { corte: 10 });
    assert.equal(r.completo, false); assert.equal(r.comparacao, undefined);
    assert.match(d.aviso, /PARCIAL.*Sem comparação com outubro/);
}
// 4) vazio não gera arquivo; aviso de restrição vai no rodapé
assert.deepEqual(await gerar(BASE, []), { vazio: true });
{
    const a = validarRelatorio(BASE);
    const r = await montarRelatorio(a, erp(DADOS), { restrito: true });
    assert.ok(r.desenho.rodape.some((t) => /pode ver no Sankhya/.test(t)));
}
// 5) série: vira o ano em ordem, preenche mês parado
assert.deepEqual(serieNoTempo([{ chave: '01/2027', valor: 3 }, { chave: '11/2026', valor: 1 }, { chave: '(vazio)', valor: 9 }], 'mes'),
    { pontos: [{ rotulo: '11/26', valor: 1 }, { rotulo: '12/26', valor: 0 }, { rotulo: '01/27', valor: 3 }], semData: 1 });
assert.equal(serieNoTempo([{ chave: '01/01/2020', valor: 1 }, { chave: '01/01/2026', valor: 1 }], 'dia').longa, true);

// 6) desenho
assert.equal(valor(-1234.5, 'reais'), '-R$ 1.234,50'); assert.equal(valor(1234, 'numero'), '1.234');
assert.equal(variacao(10, 0), null); assert.equal(variacao(50, 100), '-50,0%');
assert.equal(corDaMarca('#ffee00'), '#257de0', 'amarelo some no branco: usa a cor padrão'); assert.equal(corDaMarca('#3d3800'), '#3d3800');
assert.equal(logoValida('data:image/svg+xml;base64,AAAA'), null); assert.equal(logoValida('https://x/logo.png'), null);
assert.ok(caber('nome muito comprido mesmo', 60, 13).endsWith('…'));
{
    const casos = [await gerar(BASE), await gerar({ ...BASE, agruparPor: [], somar: [] }), await gerar({ ...BASE, evolucaoPor: undefined }),
        await gerar(BASE, DADOS.map((x) => ({ ...x, VLRNOTA: 0 }))), await gerar(BASE, DADOS.map((x) => ({ ...x, VLRNOTA: -5 }))), await gerar(BASE, [DADOS[0]])];
    casos[0].desenho.marca = { nome: 'A <b> & C', cor: 'x', logo: 'data:image/png;base64,AAAA' };
    for (const [i, c] of casos.entries()) {
        const p = desenharImagem(c.desenho);
        assert.equal(p.subarray(1, 4).toString(), 'PNG', `caso ${i}`); assert.equal(p.readUInt32BE(16), 1080);
        if (i) assert.equal((await desenharPdf(c.desenho)).subarray(0, 5).toString(), '%PDF-', `caso ${i}`);
    }
    // logo corrompida não derruba o relatório
    assert.equal((await desenharPdf(casos[0].desenho)).subarray(0, 5).toString(), '%PDF-');
}

// 7) travas
assert.ok(READ_TOOLS.has('mge_relatorio_gerar') && filtravel('mge_relatorio_gerar') && observavel('mge_relatorio_gerar'));
assert.ok(callOptionsFor('mge_relatorio_gerar').timeout > 150000);
const canal = compileAllowed(['mge_relatorio_gerar']);
assert.equal(checkChannel('mge_relatorio_gerar', { ...BASE, filtros: 'empresa 1; TOPs 55 e 97' }, canal), null, 'texto do rodapé não é filtro');
assert.match(checkChannel('mge_relatorio_gerar', { ...BASE, criteriaExpression: 'EXISTS (SELECT 1 FROM TSIUSU)' }, canal), /RECUSADO/);
assert.match(checkChannel('mge_relatorio_gerar', { ...BASE, criteriaExpression: "this.CGC_CPF LIKE '1%'" }, canal), /dado pessoal/);
assert.match(String(await checkBlocked('mge_relatorio_gerar', { ...BASE, rootEntity: 'Usuario' }, compileBlocked(['TSIUSU']), { tableOfEntity: async () => 'TSIUSU' })), /TSIUSU/);
assert.match(readFileSync(new URL('../index.js', import.meta.url), 'utf8'), /\.\.\.relatorioTools,/, 'ferramenta registrada no servidor');
console.log('relatorio: ok');
{
    const { nomeSeguro } = await import('../core/arquivos.js');
    assert.equal(nomeSeguro('Inadimplência - títulos.pdf'), 'Inadimplencia_-_titulos.pdf', 'acento sai sem deixar "_" no lugar');
}
