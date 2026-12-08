// Leitura completa e resumo (core/crud-paging.js + tools/crud-resumo.js) contra um loadRecords
// falso que imita o Sankhya 4.14: corte de 500 (limitedResultSize), teto de 2.000 com
// useDefaultRowsLimit="false", páginas de 50 com offsetPage/hasMoreResult e this.PK > ?.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    cabecalho, lerRegistros, montarLoadRecords, decodificarMensagem, listarTudo, criarResumo, resumir, validarResumo, lerCampo, ordemValida,
} from '../core/crud-paging.js';
process.env.INFISICAL_CLIENT_ID = '';
process.env.INFISICAL_CLIENT_SECRET = '';
process.env.SANKHYA_TARGET = 'SOCIAL';
process.env.SANKHYA_MGE_PASS = 'test-only';
process.env.SANKHYA_LOG_PATH = path.join(mkdtempSync(path.join(tmpdir(), 'crud-paging-')), 'audit.log');
const { chaveDaEntidade } = await import('../tools/crud-resumo.js');
const { READ_TOOLS } = await import('../core/tool-policy.js');
assert.ok(READ_TOOLS.has('mge_crud_resumir'), 'resumo é leitura (aparece em token só leitura)');

// 4.321 notas em 3 meses; valores com centavos; o parceiro 7 tem nome com "&"
const NOTAS = Array.from({ length: 4321 }, (_, i) => ({
    NUNOTA: 1000 + i * 3, // chave com buracos
    VLRNOTA: ((i * 37) % 1000) + 0.25,
    DTNEG: `${String((i % 28) + 1).padStart(2, '0')}/${['09', '10', '11'][i % 3]}/2026`,
    CODPARC: i % 9,
    Parceiro_NOMEPARC: i % 9 === 7 ? 'A & B <LTDA>' : `CLIENTE ${i % 9}`,
    Parceiro_Cidade_NOMECID: ['GOIANIA', 'ANAPOLIS', 'UBERLANDIA'][i % 9 % 3],
}));
const ITENS = NOTAS.slice(0, 260).flatMap((n) => [1, 2, 3].map((seq) => ({ NUNOTA: n.NUNOTA, SEQUENCIA: seq, VLRTOT: seq * 10 })));

function fakeErp(dados, { teto = 2000, corte = 500, pagina = 50 } = {}) {
    const pedidos = [];
    const xmlEsc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return {
        pedidos,
        async loadRecords(xml) {
            pedidos.push(xml);
            const ds = /<dataSet ([^>]*)>/.exec(xml)[1];
            const attr = (n) => new RegExp(`${n}="([^"]*)"`).exec(ds)?.[1];
            let raiz = /<entity path=""><fieldset list="([^"]*)"/.exec(xml)[1].split(',');
            if (raiz.includes('*')) raiz = Object.keys(dados[0]).filter((c) => !c.includes('_'));
            const ligs = [...xml.matchAll(/<entity path="([^"]+)"><fieldset list="([^"]*)"/g)].flatMap(([, p, l]) => l.split(',').map((c) => `${p.replace(/\./g, '_')}_${c}`));
            const campos = [...raiz, ...ligs];
            const params = [...xml.matchAll(/<parameter type="[^"]*">([^<]*)<\/parameter>/g)].map((m) => Number(m[1]));
            const expr = /<expression>([\s\S]*)<\/expression>/.exec(xml)[1].replace(/&gt;/g, '>');
            let rows = dados.slice();
            const gt = /this\.(\w+) (>=?) \?/.exec(expr);
            if (gt) rows = rows.filter((r) => (gt[2] === '>=' ? r[gt[1]] >= params[params.length - 1] : r[gt[1]] > params[params.length - 1]));
            if (/this\.CODPARC = \?/.test(expr)) rows = rows.filter((r) => r.CODPARC === params[0]);
            const ordem = attr('orderByExpression');
            if (ordem) { const ks = ordem.split(',').map((x) => x.trim().replace('this.', '')); rows.sort((a, b) => { for (const k of ks) if (a[k] !== b[k]) return a[k] - b[k]; return 0; }); }
            let head;
            if (attr('offsetPage') !== undefined) {
                const p = Number(attr('offsetPage'));
                const fatia = rows.slice(p * pagina, (p + 1) * pagina);
                head = `<entities total="${fatia.length}" hasMoreResult="${rows.length > (p + 1) * pagina}" offsetPage="${p}" offset="${p * pagina}">`;
                rows = fatia;
            } else {
                const lim = attr('useDefaultRowsLimit') === 'false' ? teto : corte;
                const cortou = rows.length > lim;
                rows = rows.slice(0, lim);
                head = `<entities total="${rows.length}"${cortou ? ` limitedResultSize="${lim}"` : ''}>`;
            }
            const meta = `<metadata><fields>${campos.map((c) => `<field name="${c}" />`).join('')}</fields></metadata>`;
            const ents = rows.map((r) => `<entity>${campos.map((c, i) => (r[c] === undefined || r[c] === null ? `<f${i} />` : `<f${i}>${xmlEsc(r[c])}</f${i}>`)).join('')}</entity>`).join('');
            return `<?xml version="1.0"?><serviceResponse serviceName="CRUDServiceProvider.loadRecords" status="1"><responseBody>${head}${meta}${ents}</entities></responseBody></serviceResponse>`;
        },
    };
}
const soma = (rows, f) => Math.round(rows.reduce((s, r) => s + r[f], 0) * 100) / 100;
const semPausa = () => Promise.resolve();

// ── cabeçalho e leitura do XML ──
assert.deepEqual(cabecalho('<entities total="500" limitedResultSize="500">'), { total: 500, hasMore: false, offsetPage: null, limitedResultSize: 500 });
assert.deepEqual(cabecalho('<entities total="50" hasMoreResult="true" offsetPage="3" offset="150">'), { total: 50, hasMore: true, offsetPage: 3, limitedResultSize: null });
assert.throws(() => lerRegistros('<serviceResponse status="0"><statusMessage><![CDATA[' + Buffer.from('Entidade X não existe').toString('base64') + ']]></statusMessage></serviceResponse>'), /Entidade X não existe/);
// mensagem real da Zapi: base64 com quebra de linha e Latin-1 ("inválido")
assert.throws(() => lerRegistros('<serviceResponse status="0"><statusMessage><![CDATA[T1JBLTAwOTA0OiAiSVRFTU5PVEEiLiJDQUJFQ0FMSE9OT1RBIi4iRFRORUciOiBpZGVudGlmaWNh\nZG9yIGluduFsaWRv]]></statusMessage></serviceResponse>'), /ORA-00904: "ITEMNOTA"\."CABECALHONOTA"\."DTNEG": identificador inválido/);
assert.equal(decodificarMensagem('Campo inexistente'), 'Campo inexistente', 'texto puro fica como está');
assert.equal(decodificarMensagem('Erro'), 'Erro', 'palavra curta que não decodifica em texto fica como está');
const lido = lerRegistros('<serviceResponse status="1"><entities><metadata><fields><field name="A" /><field name="B" /></fields></metadata><entity><f0>A &amp; B</f0><f1 /></entity><entity><f0><![CDATA[x<y]]></f0><f1>2</f1></entity></entities></serviceResponse>');
assert.deepEqual(lido.linhas, [{ A: 'A & B', B: null }, { A: 'x<y', B: '2' }]);

// ── validação ──
assert.match(validarResumo({ rootEntity: "Nota' OR 1=1" }).erro, /rootEntity inválida/);
assert.match(validarResumo({ rootEntity: 'CabecalhoNota', agruparPor: ['DTNEG:semana'] }).erro, /agruparPor inválido/);
assert.match(validarResumo({ rootEntity: 'CabecalhoNota', somar: ['VLRNOTA:mes'] }).erro, /somar inválido/);
assert.match(validarResumo({ rootEntity: 'CabecalhoNota', somar: ['VLRNOTA'], ordenarPor: 'CODPARC' }).erro, /ordenarPor/);
assert.equal(validarResumo({ rootEntity: 'CabecalhoNota', limite: 99999 }).limite, 300);
assert.equal(validarResumo({ rootEntity: 'CabecalhoNota', maxRegistros: 10 ** 9 }).maxRegistros, 300000);
assert.equal(validarResumo({ rootEntity: 'CabecalhoNota' }).criteriaExpression, '1 = 1');
assert.deepEqual(lerCampo('Parceiro.NOMEPARC'), { ligacao: 'Parceiro', campo: 'NOMEPARC', periodo: null, coluna: 'Parceiro_NOMEPARC', spec: 'Parceiro.NOMEPARC' });
assert.deepEqual(lerCampo('Parceiro.Cidade.NOMECID'), { ligacao: 'Parceiro.Cidade', campo: 'NOMECID', periodo: null, coluna: 'Parceiro_Cidade_NOMECID', spec: 'Parceiro.Cidade.NOMECID' });
assert.equal(lerCampo('A.B.C.D.E'), null, 'no máximo 3 ligações');
assert.equal(lerCampo('A..B'), null);
assert.ok(ordemValida('this.DTNEG DESC, this.NUNOTA'));
for (const ruim of ['this.NUNOTA; DROP', 'NUNOTA) UNION', '1=1', '"x"']) assert.ok(!ordemValida(ruim), ruim);
const xmlMontado = montarLoadRecords({ rootEntity: 'CabecalhoNota', raiz: ['NUNOTA'], criteria: `this.OBS = '<a&b>'`, parameters: [{ type: 'S', value: 'x"y' }] });
assert.ok(xmlMontado.includes('&lt;a&amp;b&gt;') && xmlMontado.includes('x&quot;y'), 'filtro e parâmetros escapados no XML');

// ── chave numérica: blocos de 2.000 encadeados; tudo lido, soma exata ──
{
    const erp = fakeErp(NOTAS);
    const a = validarResumo({ rootEntity: 'CabecalhoNota', agruparPor: ['DTNEG:mes'], somar: ['VLRNOTA'] });
    const r = await resumir(a, { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa });
    assert.equal(r.completo, true);
    assert.equal(r.registrosLidos, 4321);
    assert.equal(r.chamadas, 3, '2000 + 2000 + 321');
    assert.equal(r.totais.contagem, 4321);
    assert.equal(r.totais.soma.VLRNOTA, soma(NOTAS, 'VLRNOTA'));
    assert.equal(r.gruposTotal, 3);
    for (const g of r.grupos) {
        const mes = g.grupo['DTNEG:mes'].slice(0, 2);
        const doMes = NOTAS.filter((n) => n.DTNEG.slice(3, 5) === mes);
        assert.equal(g.contagem, doMes.length); assert.equal(g.soma.VLRNOTA, soma(doMes, 'VLRNOTA'));
    }
    assert.ok(r.grupos[0].soma.VLRNOTA >= r.grupos[1].soma.VLRNOTA, 'maior primeiro');
    assert.ok(erp.pedidos.every((x) => x.includes('useDefaultRowsLimit="false"') && x.includes('orderByExpression="this.NUNOTA"')));
    assert.match(erp.pedidos[1], /this\.NUNOTA &gt; \?/);
}
// ── controle: sem o encadeamento, o Sankhya corta em 500 (é o problema que o resumo resolve) ──
{
    const erp = fakeErp(NOTAS);
    const h = cabecalho(await erp.loadRecords(montarLoadRecords({ rootEntity: 'CabecalhoNota', raiz: ['NUNOTA'], criteria: '1 = 1' })));
    assert.equal(h.limitedResultSize, 500);
}
// ── ligação no agrupamento e filtro do usuário com parâmetro (o "?" da chave entra por último) ──
{
    const erp = fakeErp(NOTAS);
    const a = validarResumo({ rootEntity: 'CabecalhoNota', criteriaExpression: 'this.CODPARC = ?', parameters: [{ type: 'I', value: 7 }], agruparPor: ['Parceiro.NOMEPARC'], somar: ['VLRNOTA'] });
    const r = await resumir(a, { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa });
    const sete = NOTAS.filter((n) => n.CODPARC === 7);
    assert.equal(r.totais.contagem, sete.length);
    assert.deepEqual(r.grupos.map((g) => g.grupo['Parceiro.NOMEPARC']), ['A & B <LTDA>']);
    assert.equal(r.grupos[0].soma.VLRNOTA, soma(sete, 'VLRNOTA'));
    assert.match(erp.pedidos[0], /<entity path="Parceiro"><fieldset list="NOMEPARC"\/>/);
}
// ── chave composta com 1ª coluna numérica: blocos que partem uma nota ao meio não repetem nem pulam itens ──
{
    const erp = fakeErp(ITENS, { teto: 100 }); // 100 não é múltiplo de 3 itens por nota: corta notas ao meio
    const a = validarResumo({ rootEntity: 'ItemNota', agruparPor: ['NUNOTA'], somar: ['VLRTOT'], limite: 300 });
    const r = await resumir(a, { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA', 'SEQUENCIA'], numerica: true }), pausa: semPausa });
    assert.equal(r.completo, true);
    assert.equal(r.registrosLidos, ITENS.length);
    assert.equal(r.totais.soma.VLRTOT, soma(ITENS, 'VLRTOT'));
    assert.equal(r.gruposTotal, 260);
    assert.ok(r.grupos.every((g) => g.contagem === 3 && g.soma.VLRTOT === 60), 'cada nota com os 3 itens, uma vez só');
    assert.match(erp.pedidos[1], /this\.NUNOTA &gt;= \?/);
    assert.ok(erp.pedidos.every((x) => x.includes('orderByExpression="this.NUNOTA, this.SEQUENCIA"')));
    // uma nota com mais itens do que cabem num bloco: para e diz que é parcial (sem laço)
    const grande = [...Array.from({ length: 120 }, (_, i) => ({ NUNOTA: 1, SEQUENCIA: i + 1, VLRTOT: 1 })), { NUNOTA: 2, SEQUENCIA: 1, VLRTOT: 1 }];
    const g = await resumir(validarResumo({ rootEntity: 'ItemNota', somar: ['VLRTOT'] }), { loadRecords: fakeErp(grande, { teto: 100 }).loadRecords, chave: async () => ({ campos: ['NUNOTA', 'SEQUENCIA'], numerica: true }), pausa: semPausa });
    assert.equal(g.completo, false); assert.match(g.parcial, /NUNOTA 1 tem mais registros/); assert.equal(g.chamadas, 1, 'para no primeiro bloco');
}
// ── chave composta não numérica: páginas de 50 na ordem da chave, sem repetir nem pular ──
{
    const erp = fakeErp(ITENS);
    const a = validarResumo({ rootEntity: 'ItemNota', agruparPor: ['SEQUENCIA'], somar: ['VLRTOT'], ordenarPor: 'contagem' });
    const r = await resumir(a, { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA', 'SEQUENCIA'], numerica: false }), pausa: semPausa });
    assert.equal(r.completo, true);
    assert.equal(r.registrosLidos, ITENS.length);
    assert.equal(r.chamadas, Math.ceil(ITENS.length / 50));
    assert.equal(r.totais.soma.VLRTOT, soma(ITENS, 'VLRTOT'));
    assert.ok(erp.pedidos.every((x) => x.includes('orderByExpression="this.NUNOTA, this.SEQUENCIA"')));
    assert.match(r.leitura, /páginas de 50/);
}
// ── total múltiplo de 50: para na última página pelo hasMoreResult, sem chamada a mais ──
{
    const exatos = ITENS.slice(0, 750);
    const erp = fakeErp(exatos);
    const r = await resumir(validarResumo({ rootEntity: 'ItemNota', somar: ['VLRTOT'] }), { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA', 'SEQUENCIA'], numerica: false }), pausa: semPausa });
    assert.equal(r.chamadas, 15); assert.equal(r.registrosLidos, 750); assert.equal(r.totais.soma.VLRTOT, soma(exatos, 'VLRTOT'));
}
// ── limites: para no teto e diz que é PARCIAL ──
{
    const erp = fakeErp(NOTAS);
    const a = validarResumo({ rootEntity: 'CabecalhoNota', somar: ['VLRNOTA'], maxRegistros: 3000 });
    const r = await resumir(a, { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa });
    assert.equal(r.completo, false); assert.match(r.parcial, /PARCIAL.*3000 registros/);
    assert.equal(r.registrosLidos, 4000);
    let t = 0;
    const lento = await resumir({ ...validarResumo({ rootEntity: 'CabecalhoNota' }), prazoMs: 1000 },
        { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa, agora: () => (t += 600) });
    assert.equal(lento.completo, false); assert.match(lento.parcial, /1 s/);
}
// ── chave que não avança (dado estranho) não entra em laço ──
{
    const travado = { async loadRecords() { return '<serviceResponse status="1"><entities total="2" limitedResultSize="2"><metadata><fields><field name="NUNOTA" /></fields></metadata><entity><f0>5</f0></entity><entity><f0>5</f0></entity></entities></serviceResponse>'; } };
    const r = await resumir(validarResumo({ rootEntity: 'CabecalhoNota' }), { loadRecords: travado.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa });
    assert.equal(r.completo, false); assert.equal(r.chamadas, 2);
}
// ── ligação de 2 níveis no agrupamento (Parceiro.Cidade.NOMECID) ──
{
    const erp = fakeErp(NOTAS);
    const r = await resumir(validarResumo({ rootEntity: 'CabecalhoNota', agruparPor: ['Parceiro.Cidade.NOMECID'], somar: ['VLRNOTA'] }), { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa });
    assert.equal(r.gruposTotal, 3);
    for (const g of r.grupos) {
        const da = NOTAS.filter((n) => n.Parceiro_Cidade_NOMECID === g.grupo['Parceiro.Cidade.NOMECID']);
        assert.equal(g.contagem, da.length); assert.equal(g.soma.VLRNOTA, soma(da, 'VLRNOTA'));
    }
    assert.match(erp.pedidos[0], /<entity path="Parceiro\.Cidade"><fieldset list="NOMECID"\/>/);
}
// ── todas=true: lista o filtro inteiro até maxLinhas; passou disso, avisa que é parcial ──
{
    const erp = fakeErp(NOTAS);
    const io = { loadRecords: erp.loadRecords, chave: async () => ({ campos: ['NUNOTA'], numerica: true }), pausa: semPausa };
    const base = { rootEntity: 'CabecalhoNota', criteriaExpression: 'this.CODPARC = ?', parameters: [{ type: 'I', value: 7 }], prazoMs: 120000 };
    const sete = NOTAS.filter((n) => n.CODPARC === 7);
    const tudo = await listarTudo({ ...base, campos: [lerCampo('VLRNOTA'), lerCampo('Parceiro.NOMEPARC')], maxLinhas: 5000 }, io);
    assert.equal(tudo.completo, true); assert.equal(tudo.quantidade, sete.length); assert.equal(tudo.aviso, undefined);
    assert.deepEqual(tudo.linhas.map((l) => Number(l.NUNOTA)), sete.map((n) => n.NUNOTA), 'todas, na ordem, sem repetir');
    assert.equal(tudo.linhas[0].Parceiro_NOMEPARC, 'A & B <LTDA>');
    const cortado = await listarTudo({ ...base, campos: '*', maxLinhas: 100 }, io);
    assert.equal(cortado.completo, false); assert.equal(cortado.quantidade, 100); assert.match(cortado.aviso, /mais de 100 linhas/);
    assert.ok('DTNEG' in cortado.linhas[0], 'fieldset * traz os campos da entidade');
    const grandeErp = fakeErp(NOTAS);
    const muitas = await listarTudo({ rootEntity: 'CabecalhoNota', criteriaExpression: '1 = 1', campos: '*', maxLinhas: 2500, prazoMs: 120000 }, { ...io, loadRecords: grandeErp.loadRecords });
    assert.equal(muitas.quantidade, 2500); assert.equal(muitas.completo, false); assert.equal(grandeErp.pedidos.length, 2, 'para assim que passa do limite');
}
// ── sem chave primária: recusa (sem chave a leitura em blocos não é confiável) ──
await assert.rejects(resumir(validarResumo({ rootEntity: 'X' }), { loadRecords: async () => '', chave: async () => ({ campos: [], numerica: false }) }), /chave primária/);
// ── resumo sem agrupamento: só totais ──
{
    const res = criarResumo([], [lerCampo('V')]);
    res.add([{ V: '1.10' }, { V: '2.20' }, { V: null }, { V: 'x' }]);
    assert.deepEqual(res.resultado('V', 10), { totais: { contagem: 4, soma: { V: 3.3 } }, gruposTotal: 1, grupos: [] });
}
// ── descoberta da chave: Oracle, SQL Server e entidade inválida (nada vai para o SQL) ──
{
    const sqls = [];
    const q = (respostas) => async (sql) => { sqls.push(sql); for (const [re, rows] of respostas) if (re.test(sql)) return { responseBody: { rows } }; return { responseBody: { rows: [] } }; };
    const ora = q([[/TDDINS/, [['TGFCAB']]], [/USER_CONSTRAINTS/, [['NUNOTA']]], [/TDDCAM/, [['I']]]]);
    assert.deepEqual(await chaveDaEntidade('CabecalhoNota', ora, 'oracle'), { campos: ['NUNOTA'], numerica: true });
    const mssql = q([[/TDDINS/, [['TGFITE']]], [/INFORMATION_SCHEMA/, [['NUNOTA'], ['SEQUENCIA']]]]);
    assert.deepEqual(await chaveDaEntidade('ItemNota', mssql, 'sqlserver'), { campos: ['NUNOTA', 'SEQUENCIA'], numerica: false }, 'sem tipo no TDDCAM: não numérica');
    const mssqlNum = q([[/TDDINS/, [['TGFITE']]], [/INFORMATION_SCHEMA/, [['NUNOTA'], ['SEQUENCIA']]], [/TDDCAM/, [['I']]]]);
    assert.deepEqual(await chaveDaEntidade('ItemNota', mssqlNum, 'sqlserver'), { campos: ['NUNOTA', 'SEQUENCIA'], numerica: true });
    const n = sqls.length;
    assert.deepEqual(await chaveDaEntidade("X' OR '1'='1", ora, 'oracle'), { campos: [], numerica: false });
    assert.equal(sqls.length, n, 'nome inválido não consulta');
    const texto = q([[/TDDINS/, [['TSIUSU']]], [/USER_CONSTRAINTS/, [['NOMEUSU']]], [/TDDCAM/, [['S']]]]);
    assert.deepEqual(await chaveDaEntidade('Usuario', texto), { campos: ['NOMEUSU'], numerica: false });
}
console.log('crud-paging: ok');
