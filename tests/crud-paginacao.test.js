// Leitura completa e resumo pelo loadRecords (core/crud-paginacao.js), contra um Sankhya simulado
// com as regras medidas na Zapi: corte padrão de 500 (limitedResultSize), offsetPage de 50 com
// hasMoreResult, e useDefaultRowsLimit="false" com teto core.max.result.size.
import assert from 'node:assert/strict';
import {
    avisoDeCorte, camposDe, chaveNumerica, lerResposta, lerTudo, montarDataSet, nomeNoResultado, resumir,
} from '../core/crud-paginacao.js';

// ── base simulada: 1.234 notas, chave NUNOTA com buracos, 3 UFs, 2 empresas ──
const UFS = ['GO', 'MG', 'SP'];
const BASE = Array.from({ length: 1234 }, (_, i) => ({
    NUNOTA: 1000 + i * 3, VLRNOTA: ((i % 97) + 0.25).toFixed(2), CODEMP: i % 2 ? 1 : 10, Parceiro_UF: UFS[i % 3],
}));

function sankhya({ teto = 200, padrao = 500, pagina = 50, chaveTravada = false } = {}) {
    const pedidos = [];
    const chamar = async (xml) => {
        pedidos.push(xml);
        const ds = /<dataSet ([^>]*)>/.exec(xml)[1];
        const at = (n) => new RegExp(`${n}="([^"]*)"`).exec(ds)?.[1];
        const expr = /<expression>([\s\S]*?)<\/expression>/.exec(xml)[1].replace(/&gt;/g, '>').replace(/&lt;/g, '<');
        const params = [...xml.matchAll(/<parameter type="[^"]*">([^<]*)<\/parameter>/g)].map((m) => m[1]);
        let rows = BASE.slice();
        let pi = 0;
        if (/this\.CODEMP = \?/.test(expr)) { const v = Number(params[pi++]); rows = rows.filter((r) => r.CODEMP === v); }
        if (/this\.NUNOTA > \?/.test(expr)) { const v = Number(params[pi++]); rows = rows.filter((r) => chaveTravada || r.NUNOTA > v); }
        if (at('orderByExpression') === 'this.NUNOTA') rows.sort((a, b) => a.NUNOTA - b.NUNOTA);
        const campos = [...xml.matchAll(/<entity path="([^"]*)"><fieldset list="([^"]*)"\/>/g)]
            .flatMap(([, p, l]) => l.split(',').map((f) => (p ? `${p.replace(/\./g, '_')}_${f}` : f)));
        let head;
        if (at('offsetPage') !== undefined) {
            const p = Number(at('offsetPage'));
            const fatia = rows.slice(p * pagina, (p + 1) * pagina);
            head = `total="${fatia.length}" hasMoreResult="${rows.length > (p + 1) * pagina}" offsetPage="${p}"`;
            rows = fatia;
        } else {
            const lim = at('useDefaultRowsLimit') === 'false' ? teto : padrao;
            head = rows.length > lim ? `total="${lim}" limitedResultSize="${lim}"` : `total="${rows.length}"`;
            rows = rows.slice(0, lim);
        }
        const ents = rows.map((r) => `<entity>${campos.map((c, i) => (r[c] === undefined ? `<f${i}/>` : `<f${i}>${r[c]}</f${i}>`)).join('')}</entity>`).join('');
        return `<?xml version="1.0"?><serviceResponse serviceName="CRUDServiceProvider.loadRecords" status="1"><responseBody><entities ${head}><metadata><fields>${campos.map((c) => `<field name="${c}" />`).join('')}</fields></metadata>${ents}</entities></responseBody></serviceResponse>`;
    };
    return { chamar, pedidos };
}
const somaBase = (rows) => Math.round(rows.reduce((s, r) => s + Number(r.VLRNOTA), 0) * 100) / 100;

// ── montagem do XML ──
{
    const xml = montarDataSet({ rootEntity: 'CabecalhoNota', campos: ['NUNOTA', 'Parceiro.NOMEPARC', 'Parceiro.Cidade.NOMECID'], criteriaExpression: 'this.VLRNOTA < ? AND this.X = "a"', parameters: [{ type: 'F', value: '5<6' }], offsetPage: 2, orderBy: 'this.NUNOTA' });
    assert.match(xml, /<entity path=""><fieldset list="NUNOTA"\/><\/entity><entity path="Parceiro"><fieldset list="NOMEPARC"\/><\/entity><entity path="Parceiro.Cidade"><fieldset list="NOMECID"\/><\/entity>/);
    assert.match(xml, /offsetPage="2"/); assert.match(xml, /orderByExpression="this.NUNOTA"/); assert.match(xml, /includePresentationFields="N"/);
    assert.match(xml, /this.VLRNOTA &lt; \? AND this.X = &quot;a&quot;/, 'expressão escapada');
    assert.match(xml, /<parameter type="F">5&lt;6<\/parameter>/);
    assert.doesNotMatch(montarDataSet({ rootEntity: 'A', campos: [] }), /useDefaultRowsLimit/);
    assert.match(montarDataSet({ rootEntity: 'A', campos: [] }), /<fieldset list="\*"\/>/);
    assert.throws(() => montarDataSet({ rootEntity: 'A" x="1', campos: [] }), /entidade inválida/);
    assert.throws(() => camposDe('NUNOTA,VLR NOTA'), /campo inválido/);
    assert.throws(() => camposDe(['A"/><x']), /campo inválido/);
    assert.deepEqual(camposDe(' A, B ,A,Parceiro.NOMEPARC'), ['A', 'B', 'Parceiro.NOMEPARC']);
    assert.equal(nomeNoResultado('Parceiro.Cidade.NOMECID'), 'Parceiro_Cidade_NOMECID');
}
// ── leitura da resposta ──
{
    const r = lerResposta('<serviceResponse status="1"><responseBody><entities total="2" limitedResultSize="2"><metadata><fields><field name="A" /><field name="B" /></fields></metadata><entity><f0>1</f0><f1><![CDATA[x <y>]]></f1></entity><entity><f0/><f1>a &amp; b</f1></entity></entities></responseBody></serviceResponse>');
    assert.deepEqual(r.campos, ['A', 'B']);
    assert.deepEqual(r.linhas, [['1', 'x <y>'], [null, 'a & b']]);
    assert.equal(r.limitado, 2); assert.equal(r.temMais, false);
    assert.equal(lerResposta('<serviceResponse status="1"><responseBody><entities total="0" hasMoreResult="true"></entities></responseBody></serviceResponse>').temMais, true);
    const msg = Buffer.from('Campo inexistente: XPTO').toString('base64');
    assert.throws(() => lerResposta(`<serviceResponse status="0"><statusMessage><![CDATA[${msg}]]></statusMessage></serviceResponse>`), /Campo inexistente: XPTO/);
    assert.throws(() => lerResposta('<html>erro</html>'), /Sankhya/);
    // aviso de corte: só quando o Sankhya cortou
    assert.match(avisoDeCorte('<entities total="500" limitedResultSize="500">'), /cortou este resultado em 500 linhas.*mge_crud_resumir/);
    assert.equal(avisoDeCorte('<entities total="424">'), null);
}
// ── leitura completa pela chave: todas as linhas, sem repetir, em blocos do teto ──
{
    const s = sankhya({ teto: 200 });
    const r = await lerTudo({ rootEntity: 'CabecalhoNota', campos: ['VLRNOTA'], chave: 'NUNOTA' }, s.chamar);
    assert.equal(r.completo, true); assert.equal(r.modo, 'chave');
    assert.equal(r.linhas.length, 1234);
    assert.equal(new Set(r.linhas.map((l) => l[0])).size, 1234, 'nenhuma nota repetida');
    assert.equal(r.chamadas, Math.ceil(1234 / 200));
    assert.ok(s.pedidos.every((x) => /useDefaultRowsLimit="false"/.test(x) && /orderByExpression="this.NUNOTA"/.test(x)));
    // a chave entra nos campos mesmo sem ser pedida, e o filtro do usuário vem antes do "> ?"
    const s2 = sankhya({ teto: 100 });
    const r2 = await lerTudo({ rootEntity: 'CabecalhoNota', campos: ['VLRNOTA'], chave: 'NUNOTA', criteriaExpression: 'this.CODEMP = ?', parameters: [{ type: 'I', value: 10 }] }, s2.chamar);
    const emp10 = BASE.filter((b) => b.CODEMP === 10);
    assert.equal(r2.linhas.length, emp10.length); assert.equal(r2.completo, true);
    assert.match(s2.pedidos[1], /\(this.CODEMP = \?\) AND this.NUNOTA &gt; \?/);
    assert.match(s2.pedidos[1], /<parameter type="I">10<\/parameter><parameter type="I">\d+<\/parameter>/);
    // chave que não avança (Sankhya ignorando o filtro) = erro, nunca laço infinito nem dado repetido
    await assert.rejects(lerTudo({ rootEntity: 'CabecalhoNota', campos: ['VLRNOTA'], chave: 'NUNOTA' }, sankhya({ chaveTravada: true }).chamar), /não avançou/);
    // limite de chamadas: para e diz que é parcial
    const r3 = await lerTudo({ rootEntity: 'CabecalhoNota', campos: ['VLRNOTA'], chave: 'NUNOTA', maxChamadas: 2 }, sankhya({ teto: 200 }).chamar);
    assert.equal(r3.completo, false); assert.match(r3.motivo, /2 chamadas/); assert.equal(r3.linhas.length, 400);
    const r4 = await lerTudo({ rootEntity: 'CabecalhoNota', campos: ['VLRNOTA'], chave: 'NUNOTA', maxLinhas: 300 }, sankhya({ teto: 200 }).chamar);
    assert.equal(r4.completo, false); assert.match(r4.motivo, /300 linhas/);
}
// ── sem chave: páginas de 50 até hasMoreResult=false ──
{
    const s = sankhya();
    const r = await lerTudo({ rootEntity: 'ItemNota', campos: ['NUNOTA', 'VLRNOTA'], ordenarPor: 'NUNOTA' }, s.chamar);
    assert.equal(r.modo, 'paginas'); assert.equal(r.completo, true);
    assert.equal(r.linhas.length, 1234); assert.equal(r.chamadas, Math.ceil(1234 / 50));
    assert.equal(new Set(r.linhas.map((l) => l[0])).size, 1234);
    assert.ok(s.pedidos.every((x, i) => x.includes(`offsetPage="${i}"`)));
    const parcial = await lerTudo({ rootEntity: 'ItemNota', campos: ['NUNOTA'], maxChamadas: 3 }, sankhya().chamar);
    assert.equal(parcial.completo, false); assert.equal(parcial.linhas.length, 150);
}
// ── resumo: o mesmo total que a base inteira (o que o corte de 500 escondia) ──
{
    const r = await lerTudo({ rootEntity: 'CabecalhoNota', campos: ['Parceiro.UF', 'VLRNOTA'], chave: 'NUNOTA' }, sankhya().chamar);
    const res = resumir(r, { agruparPor: ['Parceiro.UF'], somar: ['VLRNOTA'] });
    assert.equal(res.total.contagem, 1234);
    assert.equal(res.total.somas.VLRNOTA, somaBase(BASE));
    assert.equal(res.quantidadeDeGrupos, 3);
    for (const uf of UFS) {
        const g = res.grupos.find((x) => x.grupo['Parceiro.UF'] === uf);
        const base = BASE.filter((b) => b.Parceiro_UF === uf);
        assert.equal(g.contagem, base.length, uf); assert.equal(g.somas.VLRNOTA, somaBase(base), uf);
    }
    assert.ok(res.grupos[0].somas.VLRNOTA >= res.grupos[1].somas.VLRNOTA, 'padrão: maior soma primeiro');
    // o corte de 500 daria outro número: o teste não passa por acaso
    const cortado = BASE.slice(0, 500);
    assert.notEqual(somaBase(cortado), res.total.somas.VLRNOTA);
    // ordem por contagem asc, por campo do grupo, limite e grupos omitidos
    const asc = resumir(r, { agruparPor: ['Parceiro.UF'], somar: ['VLRNOTA'], ordenarPor: 'Parceiro.UF asc', limite: 2 });
    assert.deepEqual(asc.grupos.map((g) => g.grupo['Parceiro.UF']), ['GO', 'MG']); assert.equal(asc.gruposOmitidos, 1);
    const cont = resumir(r, { agruparPor: ['Parceiro.UF'], ordenarPor: 'contagem asc' });
    assert.ok(cont.grupos[0].contagem <= cont.grupos[2].contagem);
    // total geral sem agrupamento
    const um = resumir(r, { somar: ['VLRNOTA'] });
    assert.equal(um.quantidadeDeGrupos, 1); assert.equal(um.grupos[0].contagem, 1234);
    assert.throws(() => resumir(r, { agruparPor: ['NAOVEIO'] }), /não devolveu o campo NAOVEIO/);
    // valores vazios e com vírgula
    assert.equal(resumir({ campos: ['V'], linhas: [['1,5'], [null], ['x'], ['2']] }, { somar: ['V'] }).total.somas.V, 3.5);
}
// ── chave primária pelo catálogo do banco ──
{
    const sqls = [];
    const fake = (rowsPk) => async (sql) => { sqls.push(sql); return /TDDINS/.test(sql) ? { rows: [['TGFCAB']] } : { rows: rowsPk }; };
    assert.equal(await chaveNumerica('CabecalhoNota', { consulta: fake([['NUNOTA', 'NUMBER']]), dbType: 'oracle' }), 'NUNOTA');
    assert.match(sqls.at(-1), /USER_CONSTRAINTS.*TABLE_NAME = 'TGFCAB'.*CONSTRAINT_TYPE = 'P'/);
    assert.equal(await chaveNumerica('CabecalhoNota', { consulta: fake([['NUNOTA', 'int']]), dbType: 'sqlserver' }), 'NUNOTA');
    assert.match(sqls.at(-1), /INFORMATION_SCHEMA.TABLE_CONSTRAINTS.*PRIMARY KEY/);
    assert.equal(await chaveNumerica('ItemNota', { consulta: fake([['NUNOTA', 'NUMBER'], ['SEQUENCIA', 'NUMBER']]), dbType: 'oracle' }), null, 'chave composta → páginas');
    assert.equal(await chaveNumerica('X', { consulta: fake([['CODIGO', 'VARCHAR2']]), dbType: 'oracle' }), null, 'chave texto → páginas');
    assert.equal(await chaveNumerica('X', { consulta: async () => { throw new Error('sem acesso'); }, dbType: 'oracle' }), null, 'falha → páginas');
    const n = sqls.length;
    assert.equal(await chaveNumerica("X' OR '1'='1", { consulta: fake([]), dbType: 'oracle' }), null);
    assert.equal(sqls.length, n, 'nome inválido não vira SQL');
}
console.log('crud-paginacao: ok');
