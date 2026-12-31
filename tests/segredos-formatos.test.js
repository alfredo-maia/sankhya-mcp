// Issue #204: cruza cada forma de a resposta dizer o nome do campo com cada embrulho do valor. Só dados fictícios.
import assert from 'node:assert/strict';
import { comProtecao } from '../core/protecao-dados.js';

const V = 'valor-ficticio-9'; const VAZOU = 'ficticio';
const recusas = new WeakSet();
const chama = async (name, args, t, s = {}) => (await comProtecao({ currentFeatures: () => ({ security: s }), maskOn: () => false }, { params: { name, arguments: args } }, async () => ({ content: [{ type: 'text', text: t }] }), (x) => ({ content: [{ type: 'text', text: x }] }), recusas)).content[0].text;
const casos = [['INTERNO', {}, {}], ['TEXTO', { entityName: 'ParametroSistema' }, {}], ['TELEFONE', {}, { mascararDados: true }]];
const RAW = 'mge_generic_raw_service'; const SQL = 'mge_dbexplorer_query';

// ── valor em atributo ──
const doAtributo = (n, q) => [`<field name="${n}" value=${q}/>`, `<field value=${q} name="${n}"/>`, `<field value=${q} name="${n}"></field>`, `<field name="COD" campo="${n}" value=${q}/>`, `<${n} value=${q}/>`, `<${n}><value v=${q}/></${n}>`, `<${n}><x y=${q}/></${n}>`, `<${n}><x value=${q}>1</x></${n}>`,
    `<r ${n}=${q}/>`, `<r a:${n}=${q}/>`, `<e><field name="COD"/><field name="${n}"/><r f0="7" f1=${q}/></e>`, `<e><field name="COD"/><field name="${n}"/><f1><x y=${q}/></f1></e>`];
const textos = [V, `a>${V}`, `a<b ${V}`, `d'${V}`, `name='X' ${V}`, `${V}/`, `a\n${V}`].map((v) => `"${v}"`);
for (const [n, args, s] of casos) for (const q of textos) for (const t of doAtributo(n, q)) for (const x of [t, JSON.stringify({ b: t })]) {
    const r = await chama('mge_crud_find', args, x, s); assert.ok(!r.includes(VAZOU), `${x}\n${r}`);
}
for (const q of textos) for (const t of doAtributo('NOMEUSU', q)) assert.equal(await chama('mge_crud_find', {}, t), t);

// ── resposta em JSON com o cabeçalho completo, vazio, curto ou ausente ──
const doJson = (n, x) => [{ fieldsMetadata: [], rows: [['7', x]] }, { fieldsMetadata: [{}, {}], rows: [['7', x]] }, { fieldsMetadata: [{ name: 'COD' }], rows: [['7', x]] }, { fieldsMetadata: [{ name: { $: 'COD' } }, { name: { $: n } }], rows: [['7', x]] }, { fieldsMetadata: ['COD', n], rows: [['7', x]] }, { fieldsMetadata: null, rows: [['7', x]] },
    { rows: [['7', x]] }, { result: [['7', x]] }, { responseBody: { r: { result: [['7', x]] } } }, { metadata: { fields: { field: [] } }, entity: { f0: '7', f1: x } }, { metadata: { fields: { field: [{}, {}] } }, entity: [{ f0: '7', f1: x }] }, { entity: { f0: '7', f1: x } }, { metadata: { fields: { field: [{ name: 'COD' }, { name: n }] } }, entity: { f0: '7', f1: x } }];
for (const [n, ent, s] of casos) {
    const pedidos = [[RAW, { payload: { ...ent, fields: `COD,${n}` } }], [RAW, { payload: { ...ent, x: `COD,${n}` } }]];
    if (n !== 'TELEFONE') pedidos.push(['mge_crud_find', { ...ent, fields: ['COD', n] }], [SQL, { sql: n === 'TEXTO' ? 'SELECT CODUSU, TEXTO FROM TSIPAR' : 'SELECT CODUSU, INTERNO FROM TSIUSU' }], [SQL, { sql: n === 'TEXTO' ? 'SELECT * FROM TSIPAR' : 'SELECT U.* FROM TSIUSU U' }]);
    for (const [tool, args] of pedidos) for (const x of [V, { $: V }, [V], `x ${V}`]) for (const o of doJson(n, x)) {
        const r = await chama(tool, args, JSON.stringify(o), s); assert.ok(!r.includes(VAZOU), `${tool} ${JSON.stringify(args)} ${JSON.stringify(o)}\n${r}`);
    }
}
// pedido comum volta igual, mesmo sem cabeçalho; com cabeçalho, filtrar ou contar por senha não esconde o resto
for (const o of doJson('NOMEUSU', 'ANA')) for (const [tool, args] of [[SQL, { sql: 'SELECT CODUSU, NOMEUSU FROM TSIUSU' }], [SQL, { sql: 'SELECT * FROM TGFTOP' }], [SQL, { sql: 'SELECT COUNT(*) FROM TSIUSU' }], [RAW, { payload: { fields: 'CODUSU,NOMEUSU' } }], ['mge_crud_find', { fields: ['CODUSU', 'NOMEUSU'] }]]) assert.equal(await chama(tool, args, JSON.stringify(o)), JSON.stringify(o), JSON.stringify(args));
{ const o = JSON.stringify({ fieldsMetadata: [{ name: 'NOMEUSU' }, { name: 'TEM' }], rows: [['ANA', 'S']] }); assert.equal(await chama(SQL, { sql: "SELECT NOMEUSU, CASE WHEN INTERNO IS NULL THEN 'N' ELSE 'S' END TEM FROM TSIUSU" }, o), o); }

// ── texto feito para travar: custo proporcional ao tamanho ──
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
for (const t of ['<a "'.repeat(150_000), `<a "'`.repeat(150_000), '<a b="'.repeat(100_000), `<a ${'x'.repeat(600_000)}`, `<a ${'"" '.repeat(200_000)}`, '<p name="INTERNO" '.repeat(40_000), `<p ${'name="INTERNO" '.repeat(40_000)}>`, `<INTERNO>${'<x y="1"/>'.repeat(50_000)}</INTERNO>`]) {
    const i = cpu(); await chama('mge_crud_find', {}, `${t}INTERNO`); assert.ok(cpu() - i < 1500, `${t.slice(0, 30)}: ${Math.round(cpu() - i)} ms`);
}
console.log('segredos-formatos: ok');
