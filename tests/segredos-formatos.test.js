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

// ── * em tabela com senha, escrito de qualquer jeito, sem cabeçalho ──
for (const q of ['SELECT TOP 10 * FROM TSIUSU', 'SELECT TOP (10) * FROM TSIUSU', 'SELECT DISTINCT * FROM TSIUSU', 'SELECT ALL * FROM TSIUSU', 'SELECT /*+ X */ * FROM TSIUSU', 'SELECT CODUSU, U.* FROM TSIUSU U', 'SELECT "U".* FROM TSIUSU "U"', 'SELECT TOP 5 PERCENT * FROM TSIUSU', 'SELECT * FROM (SELECT * FROM TSIUSU)', 'WITH A AS (SELECT * FROM TSIUSU) SELECT * FROM A', 'SELECT\n*\nFROM TSIUSU', 'SELECT COUNT(*) OVER () N, U.* FROM TSIUSU U'])
    for (const [tool, args] of [[SQL, { sql: q }], [RAW, { payload: { sql: q } }]]) for (const o of doJson('INTERNO', V).filter((x) => !JSON.stringify(x).includes('INTERNO'))) { const r = await chama(tool, args, JSON.stringify(o)); assert.ok(!r.includes(VAZOU), `${q} ${JSON.stringify(o)}\n${r}`); }

// ── TSIPAR com só parte do cabeçalho: a regra da linha não perde a posição ──
for (const chave of ['FTPSENHA', null, '', { $: 'FTPSENHA' }]) for (const cab of [['CHAVE'], ['CHAVE', ''], ['', 'TEXTO'], ['CHAVE', 'TEXTO'], []]) for (const s of [{}, { mascararDados: true }]) for (const [tool, args] of [[SQL, { sql: 'SELECT CHAVE, TEXTO FROM TSIPAR' }], [RAW, { payload: { entityName: 'ParametroSistema', fields: 'CHAVE,TEXTO' } }], ['mge_crud_find', { entityName: 'ParametroSistema', fields: ['CHAVE', 'TEXTO'] }]]) {
    const r = await chama(tool, args, JSON.stringify({ fieldsMetadata: cab.map((name) => ({ name })), rows: [[chave, V]] }), s); assert.ok(!r.includes(VAZOU), `${tool} ${cab} ${r}`);
}

// ── par de nome e valor: caixa, ordem e outros campos no meio ──
for (const [n, args, s] of casos) for (const [a, b] of [['nome', 'valor'], ['NOME', 'VALOR'], ['Name', 'Value'], ['CAMPO', 'CONTEUDO'], ['field', 'value'], ['coluna', 'valor']]) {
    const pares = [{ [a]: n, [b]: V }, { [b]: V, [a]: n }, { [a]: n, tipo: 'S', [b]: V }, { [b]: V, tipo: 'S', [a]: n }, { [a]: { $: n }, [b]: { $: V } }];
    const xml = [`<p><${a}>${n}</${a}><${b}>${V}</${b}></p>`, `<p><${a}>${n}</${a}><tipo>S</tipo><${b}>${V}</${b}></p>`, `<p><${b}>${V}</${b}><tipo>S</tipo><${a}>${n}</${a}></p>`, `<p><${a}>${n}</${a}><x><y>1</y></x><q/><${b}><![CDATA[${V}]]></${b}></p>`, `<p><${a}>COD</${a}><${b}>7</${b}><${a}>${n}</${a}><${b}>${V}</${b}></p>`];
    for (const t of [...pares.map((p) => JSON.stringify(p)), ...pares.slice(0, 4).map((p) => `erro: ${JSON.stringify(p)} fim`), ...pares.slice(0, 4).map((p) => `erro: ${JSON.stringify(JSON.stringify(p))} fim`), ...xml]) { const r = await chama('mge_crud_find', args, t, s); assert.ok(!r.includes(VAZOU), `${t}\n${r}`); if (t.includes('>7<')) assert.match(r, />7</); }
    for (const t of xml.map((x) => x.replaceAll(n, 'NOMEUSU'))) assert.equal(await chama('mge_crud_find', {}, t), t);
}

// ── vários pares no mesmo grupo, nas duas ordens, com o segredo em cada posição ──
for (const [n, args, s] of casos) for (const total of [2, 3, 4]) for (let onde = 0; onde < total; onde += 1) for (const inverso of [false, true]) for (const [a, b] of [['nome', 'valor'], ['name', 'value'], ['CAMPO', 'CONTEUDO']]) for (const meio of ['', '<tipo>S</tipo>', '<q/>']) for (const pai of [(x) => x, (x) => `<r><p>${x}</p><p><${a}>COD</${a}><${b}>7</${b}></p></r>`]) {
    const par = (nome, v) => { const x = [`<${a}>${nome}</${a}>`, `<${b}>${v}</${b}>`]; return (inverso ? x.reverse() : x).join(meio); };
    const t = pai(Array.from({ length: total }, (_, i) => (i === onde ? par(n, V) : par(`COD${i}`, `7${i}`))).join('')); const r = await chama('mge_crud_find', args, t, s);
    assert.ok(!r.includes(VAZOU), `${t}\n${r}`);
    if (!inverso) assert.equal(r, t.replace(V, '[protegido]')); // na ordem comum, os vizinhos continuam
    assert.equal(await chama('mge_crud_find', {}, t.replaceAll(n, 'NOMEUSU')), t.replaceAll(n, 'NOMEUSU'));
}
{ const t = `<p><valor>FTPSENHA</valor><nome>CHAVE</nome></p><p><valor>${V}</valor><nome>TEXTO</nome></p>`; for (const x of [t, t.replaceAll('</p><p>', '')]) assert.ok(!(await chama('mge_crud_find', { entityName: 'ParametroSistema' }, x)).includes(VAZOU), x); }

// ── linha solta em JSON ──
for (const args of [{ fields: 'COD,INTERNO' }, { x: 'COD,INTERNO' }]) for (const o of [{ result: ['7', V] }, { fields: ['COD', 'INTERNO'], values: ['7', V] }, ['7', V], { r: [{ v: ['7', V] }] }]) assert.ok(!(await chama(RAW, { payload: args }, JSON.stringify(o))).includes(VAZOU), JSON.stringify(o));
for (const s of [{}, { mascararDados: true }]) { const o = { avisos: ['um', 'dois', 'tres'], ids: [1, 2] }; assert.deepEqual(JSON.parse(await chama(RAW, { payload: { x: 1 } }, JSON.stringify(o), s)), o); }
assert.ok(!(await chama(RAW, { payload: { fields: 'COD,TELEFONE' } }, JSON.stringify({ result: ['7', V] }), { mascararDados: true })).includes(VAZOU));
for (const args of [{ fields: 'CHAVE,TEXTO' }, { x: 'CHAVE,TEXTO' }]) for (const chave of ['FTPSENHA', null, { $: 'FTPSENHA' }]) for (const cel of [{ type: 'S', value: V }, { value: V, type: 'S', scale: 0 }, { $: V }]) assert.ok(!(await chama(RAW, { payload: { entityName: 'ParametroSistema', ...args } }, JSON.stringify({ result: [chave, cel] }))).includes(VAZOU), JSON.stringify(cel));
assert.ok(!(await chama(RAW, { payload: { fields: 'CODUSU,INTERNO' } }, JSON.stringify({ result: [7, { type: 'S', conteudoBruto: V }] }))).includes(VAZOU));
// duas pessoas com dois campos: são linhas com nome, não células
{ const o = [{ CODUSU: 1, INTERNO: V }, { CODUSU: 2, INTERNO: V }]; assert.deepEqual(JSON.parse(await chama(RAW, { payload: { fields: 'CODUSU,INTERNO' } }, JSON.stringify({ r: o }))).r, o.map((x) => ({ ...x, INTERNO: '[protegido]' }))); }
assert.ok(!(await chama(RAW, { payload: { x: 'CODUSU,INTERNO' } }, JSON.stringify({ result: [7, { type: 'S', conteudoBruto: V }] }))).includes(VAZOU));
// várias linhas f0, f1 com o cabeçalho em ordem diferente da pedida: vale o cabeçalho
for (const [n, ent, s] of casos) for (const total of [1, 2, 3, 4]) for (const chave of ['fields', 'x']) {
    const o = { metadata: { fields: { field: [{ name: n }, { name: 'COD' }] } }, entity: Array.from({ length: total }, (_, i) => ({ f0: { $: V }, f1: { $: `7${i}` } })) };
    const r = JSON.parse(await chama(RAW, { payload: { ...ent, [chave]: `COD,${n}` } }, JSON.stringify(o), s)); assert.deepEqual(r.entity.map((x) => [JSON.stringify(x.f0).includes(VAZOU), x.f1.$]), o.entity.map((x) => [false, x.f1.$]));
}
// a resposta traz o próprio cabeçalho, em ordem diferente da pedida, em qualquer ferramenta
for (const [n, ent, s] of casos) for (const H of ['fields', 'columns', 'COLUNAS']) for (const cab of [['COD', n], `COD,${n}`, [{ name: 'COD' }, { name: n }]]) for (const [tool, args] of [[RAW, { payload: { ...ent, fields: `${n},COD` } }], [RAW, { payload: { ...ent, x: 1 } }], ['mge_crud_find', ent]]) for (const o of [{ [H]: cab, values: ['7', V] }, { [H]: cab, rows: [['7', V], ['8', V], ['9', V]] }, { rows: [['7', V]], [H]: cab }]) { const r = await chama(tool, args, JSON.stringify(o), s); assert.ok(!r.includes(VAZOU), `${JSON.stringify(o)}\n${r}`); if (tool === 'mge_crud_find') assert.match(r, /"7"/); }
for (const [n, ent, s] of casos) for (const h of ['COD,', '']) for (const x of [`<fieldset list="${h}${n}"/>`, `<fields>${h}${n}</fields>`]) for (const e of h ? [`<e f0="7" f1="${V}"/>`, `<e><f0>7</f0><f1>${V}</f1></e>`] : [`<e f0='${V}'/>`, `<e><f0>${V}</f0></e>`]) assert.ok(!(await chama('mge_crud_find', ent, `<r>${x}${e}</r>`, s)).includes(VAZOU), x + e);
for (const [n, ent, s] of casos) for (const o of [{ columns: [n], rows: [[V], [V]] }, { columns: n, values: [V] }]) assert.ok(!(await chama('mge_crud_find', ent, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
// coluna sem nome no meio do cabeçalho, e duas tabelas seguidas
for (const [n, ent, s] of casos) {
    for (const o of [{ columns: [null, n], rows: [['7', V]] }, { columns: ['COD', null, n], rows: [['7', '8', V]] }, { columns: `COD,,${n}`, values: ['7', '8', V] }, { columns: [{}, { name: n }], values: ['7', V] }]) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, fields: `${n},COD` } }]]) assert.ok(!(await chama(tool, args, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
    for (const e of [(v) => `<e f0="${v}"/>`, (v) => `<e><f0>${v}</f0></e>`]) { const x = `<r><field name="COD"/>${e('7')}<field name="${n}"/>${e(V)}</r>`; const r = await chama('mge_crud_find', ent, x, s); assert.ok(!r.includes(VAZOU) && r.includes('7'), r); }
}
// tabelas vizinhas com cabeçalhos de estilos diferentes
for (const [n, ent, s] of casos) {
    const linhas = [['COD', n], ['7', V]]; const outra = { columns: ['COD', 'STATUS'], rows: [['8', 'ATIVO']] };
    for (const o of [[linhas, outra], [outra, linhas], { a: linhas, b: outra }]) assert.ok(!(await chama('mge_crud_find', ent, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
    for (const e of [(a, b) => `<e f0="${a}" f1="${b}"/>`, (a, b) => `<e><f0>${a}</f0><f1>${b}</f1></e>`]) {
        const lista = `<fieldset list="COD,${n}"/>${e('7', V)}`; const campos = `<field name="${n}"/><field name="COD"/>${e(V, '7')}`;
        for (const x of [`<r>${lista}${campos}</r>`, `<r>${campos}${lista}</r>`]) assert.ok(!(await chama('mge_crud_find', ent, x, s)).includes(VAZOU), x);
    }
}
// nomes na primeira linha com coluna em branco ou depois de um título; tabela vazia antes da que tem dados
for (const [n, ent, s] of casos) {
    for (const o of [[[null, n], ['7', V]], [['', n], ['7', V]], [[{}, n], ['7', V]], [['RELATORIO'], ['COD', n], ['7', V]], { data: [[null, n], ['7', V]] }, [{ f0: 'COD', f1: n }, { f0: '7', f1: V }]]) assert.ok(!(await chama('mge_crud_find', ent, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
    const c = (...l) => l.map((x) => `<field name="${x}"/>`).join('');
    for (const e of [(a, b) => `<e f0="${a}" f1="${b}"/>`, (a, b) => `<e><f0>${a}</f0><f1>${b}</f1></e>`]) for (const x of [`<r>${c('COD', 'STATUS')}</r><r>${c('COD', n)}${e('7', V)}</r>`, `<r>${c('COD')}<rows/>${c('COD', n)}${e('7', V)}</r>`, `<r>${c(n, 'COD')}</r><r>${c('COD', n)}${e('7', V)}</r>`, `<r>${e('COD', n)}${e('7', V)}</r>`]) assert.ok(!(await chama('mge_crud_find', ent, x, s)).includes(VAZOU), x);
}
// F1 maiúsculo, rótulo com acento e nome da coluna em tag interna
for (const [n, ent, s] of casos) {
    for (const o of [{ metadata: { fields: { field: [{ name: 'COD' }, { name: n }] } }, entities: { entity: [{ F0: { $: '7' }, F1: { $: V } }] } }, [['Código', n], ['7', V]], [['Data de emissão', n], ['7', V]]]) assert.ok(!(await chama('mge_crud_find', ent, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
    for (const c of [(x) => `<field><name>${x}</name></field>`, (x) => `<field>${x}</field>`]) for (const f of ['f', 'F']) { const x = `<r>${c('COD')}${c(n)}<e><${f}0>7</${f}0><${f}1>${V}</${f}1></e></r>`; const r = await chama('mge_crud_find', ent, x, s); assert.ok(!r.includes(VAZOU) && r.includes('7'), r); }
    // loadView: o pedido traz a lista em fields.field.$
    assert.ok(!(await chama(RAW, { payload: { ...ent, query: { viewName: 'VW', fields: { field: { $: `COD, ${n}` } } } } }, JSON.stringify({ responseBody: { result: [['7', V]] } }), s)).includes(VAZOU));
}
// lista de colunas no XML com quebra de linha e recuo; nome com prefixo da entidade
for (const [n, ent, s] of casos) {
    for (const sep of [',\n        ', ' ,\t', '\r\n,', ' ; ']) for (const h of [`<fields>COD${sep}${n}</fields>`, `<fieldset list="COD${sep}${n}"/>`, `<fields><![CDATA[COD${sep}${n}]]></fields>`]) for (const e of [`<e f0="7" f1="${V}"/>`, `<e><f0>7</f0><f1>${V}</f1></e>`]) { const r = await chama('mge_crud_find', ent, `<r>${h}${e}</r>`, s); assert.ok(!r.includes(VAZOU) && r.includes('7'), h + r); }
}
for (const n of ['Usuario.INTERNO', 'Usuario_INTERNO', 'Usuario.SENHA', 'Usuario_SENHA']) for (const o of [`<r><field name="COD"/><field name="${n}"/><e><f0>7</f0><f1>${V}</f1></e></r>`, JSON.stringify({ metadata: { fields: { field: [{ name: 'COD' }, { name: n }] } }, entities: { entity: { f0: { $: '7' }, f1: { $: V } } } })]) assert.ok(!(await chama('mge_crud_find', {}, o)).includes(VAZOU), o);
// prefixo de namespace nas posições
for (const [n, ent, s] of casos) for (const h of [`<fields>COD,${n}</fields>`, `<field name="COD"/><field name="${n}"/>`, `<s:field name="COD"/><s:field name="${n}"/>`]) for (const e of [`<e s:f0="7" s:f1="${V}"/>`, `<e><s:f0>7</s:f0><s:f1>${V}</s:f1></e>`]) { const r = await chama('mge_crud_find', ent, `<r>${h}${e}</r>`, s); assert.ok(!r.includes(VAZOU) && r.includes('7'), h + r); }
// tag com o caminho da entidade; cabeçalho com outra palavra para a coluna
for (const n of ['Usuario.INTERNO', 'Usuario.SENHA', 'Usuário.SENHA']) for (const x of [`<r><CODUSU>7</CODUSU><${n}>${V}</${n}></r>`, `<e CODUSU="7" ${n}="${V}"/>`]) { const r = await chama('mge_crud_find', {}, x); assert.ok(!r.includes(VAZOU) && r.includes('7'), r); }
for (const [n, ent, s] of casos) for (const c of ['column', 'coluna', 'campo', 'col']) for (const e of [`<e f0="7" f1="${V}"/>`, `<e><f0>7</f0><f1>${V}</f1></e>`]) { const r = await chama('mge_crud_find', ent, `<r><columns><${c} name="COD"/><${c} name="${n}"/></columns>${e}</r>`, s); assert.ok(!r.includes(VAZOU) && r.includes('7'), r); }
// linhas sem cabeçalho: valor comum igual ao nome de um campo protegido não libera as outras colunas
for (const [sql, rows] of [['SELECT TIPO, SENHA FROM AD_CONF', [['INTERNO', V], ['EXTERNO', V]]], ['SELECT TIPO, SENHA FROM AD_CONF', [['EXTERNO', V], ['INTERNO', V]]], ['SELECT CHAVE, TEXTO FROM TSIPAR', [['FTPSENHA', V], ['SINTAUX', V]]]])
    for (const o of [{ rows }, { result: rows }, rows, { fieldsMetadata: [], rows }, { rows: rows.map(([a, b]) => ({ f0: a, f1: b })) }, [{ columns: ['SENHA', 'COD', 'X'], rows: [] }, { rows }]]) assert.ok(!(await chama(SQL, { sql }, JSON.stringify(o))).includes(VAZOU), JSON.stringify(o));
// pedido com segredo: valor só passa se o cabeçalho da própria tabela disser o nome dele
for (const [sql, o] of [
    ['SELECT SENHA, TOKEN FROM AD_CONF', { fieldsMetadata: [{ name: 'SENHA' }, {}], rows: [[V, V]] }], ['SELECT SENHA, TOKEN FROM AD_CONF', { columns: ['SENHA', null], rows: [[V, V]] }],
    ['SELECT SENHA, TOKEN FROM AD_CONF', { metadata: { fields: { field: [{ name: 'SENHA' }, {}] } }, entities: { entity: { f0: { $: V }, f1: { $: V } } } }],
    ...['FTPSENHA', null].flatMap((ch) => [{ columns: ['TEXTO', 'CHAVE'], rows: [] }, { fieldsMetadata: [{ name: 'TEXTO' }, { name: 'CHAVE' }], rows: [] }].map((vazia) => ['SELECT CHAVE, TEXTO FROM TSIPAR', [vazia, { rows: [[ch, V]] }]])),
]) assert.ok(!(await chama(SQL, { sql }, JSON.stringify(o))).includes(VAZOU), JSON.stringify(o));
for (const o of [{ fieldsMetadata: [{ name: 'CODUSU' }, { name: 'SENHA' }], rows: [['7', V]] }, { columns: ['CODUSU', 'SENHA'], rows: [['7', V]] }]) { const r = await chama(SQL, { sql: 'SELECT CODUSU, SENHA FROM AD_CONF' }, JSON.stringify(o)); assert.ok(!r.includes(VAZOU) && r.includes('"7"'), r); }
// o mesmo em XML
for (const e of [(a, b) => `<e f0="${a}" f1="${b}"/>`, (a, b) => `<e><f0>${a}</f0><f1>${b}</f1></e>`]) {
    const campos = (...l) => l.map((n) => (n ? `<field name="${n}"/>` : '<field/>')).join('');
    for (const [sql, x] of [
        ...['<fields>SENHA,</fields>', '<fields>SENHA</fields>', '<fieldset list="SENHA,"/>', campos('SENHA', ''), campos('SENHA')].map((h) => ['SELECT SENHA, TOKEN FROM AD_CONF', `<r>${h}${e(V, V)}</r>`]),
        ...['<fields>TEXTO,CHAVE</fields>', campos('TEXTO', 'CHAVE'), `<metadata><fields>${campos('TEXTO', 'CHAVE')}</fields></metadata>`].flatMap((h) => [`<r>${h}</r><r>${e('FTPSENHA', V)}</r>`, `<z><t>${h}</t><u>${e('FTPSENHA', V)}</u></z>`].map((y) => ['SELECT CHAVE, TEXTO FROM TSIPAR', y])),
    ]) assert.ok(!(await chama(SQL, { sql }, x)).includes(VAZOU), x);
    for (const h of ['<fields>CODUSU,SENHA</fields>', '<fieldset list="CODUSU,SENHA"/>', campos('CODUSU', 'SENHA'), `<metadata><fields>${campos('CODUSU', 'SENHA')}</fields></metadata>`]) for (const x of [`<r>${h}${e('7', V)}</r>`, `<r>${h}<entities>${e('7', V)}</entities></r>`, `<a>${h}${e('7', V)}</a><a>${h}${e('7', V)}</a>`]) { const r = await chama(SQL, { sql: 'SELECT CODUSU, SENHA FROM AD_CONF' }, x); assert.ok(!r.includes(VAZOU) && r.includes('7'), x + r); }
}
// lista em atributo da tabela vale só dentro dela; cabeçalho vazio encerra o anterior
for (const e of [(a, b) => `<e f0="${a}" f1="${b}"/>`, (a, b) => `<e><f0>${a}</f0><f1>${b}</f1></e>`]) {
    for (const [sql, l, v] of [['SELECT CODUSU, INTERNO FROM TSIUSU', 'INTERNO,CODUSU', '7'], ['SELECT CHAVE, TEXTO FROM TSIPAR', 'TEXTO,CHAVE', 'FTPSENHA']]) for (const x of [`<r><t fields="${l}"/><t>${e(v, V)}</t></r>`, `<r><t fields="${l}"></t><t>${e(v, V)}</t></r>`, `<t columns="${l}"/>${e(v, V)}`, `<r><fields>${l}</fields><rows/><fields/>${e(v, V)}</r>`, `<r><fields>${l}</fields><fields></fields>${e(v, V)}</r>`]) assert.ok(!(await chama(SQL, { sql }, x)).includes(VAZOU), x);
    const r = await chama(SQL, { sql: 'SELECT CODUSU, INTERNO FROM TSIUSU' }, `<r><t fields="CODUSU,INTERNO">${e('7', V)}</t></r>`); assert.ok(!r.includes(VAZOU) && r.includes('7'), r);
}
// um cabeçalho libera só a primeira tabela depois dele, e qualquer embrulho vazio o encerra
for (const e of [(a, b) => `<e f0="${a}" f1="${b}"/>`, (a, b) => `<e><f0>${a}</f0><f1>${b}</f1></e>`]) for (const [sql, l, v] of [['SELECT CODUSU, INTERNO FROM TSIUSU', ['INTERNO', 'CODUSU'], '7'], ['SELECT CHAVE, TEXTO FROM TSIPAR', ['TEXTO', 'CHAVE'], 'FTPSENHA']]) {
    for (const h of [`<fields>${l}</fields>`, `<metadata><fields>${l.map((n) => `<field name="${n}"/>`).join('')}</fields></metadata>`]) for (const x of [
        ...['<metadata/>', '<metadata></metadata>', '<metadata><fields/></metadata>', '<headers/>', '<columns> </columns>'].flatMap((m) => [`<r>${h}<rows/>${m}${e(v, V)}</r>`, `<r>${h}${m}<rows>${e(v, V)}</rows></r>`]),
        `<r>${h}<rows/><rows>${e(v, V)}</rows></r>`, `<r>${h}<a/><b>${e(v, V)}</b></r>`, `${h}<rows></rows><rows>${e(v, V)}</rows>`,
    ]) assert.ok(!(await chama(SQL, { sql }, x)).includes(VAZOU), x);
    const x = `<responseBody><entities total="2"><metadata><fields><field name="CODUSU"/><field name="INTERNO"/></fields></metadata>${e('7', V)}${e('8', V)}</entities></responseBody>`;
    const r = await chama(SQL, { sql: 'SELECT CODUSU, INTERNO FROM TSIUSU' }, x); assert.ok(!r.includes(VAZOU) && r.includes('7') && r.includes('8'), r);
}
// tabela dentro de tabela, cada uma com o seu cabeçalho: antes, dentro e depois do detalhe
{
    const meta = (...l) => ({ metadata: { fields: { field: l.map((name) => ({ name })) } } }); const linha = (a, b) => ({ f0: { $: a }, f1: { $: b } });
    const campos = (...l) => l.map((n) => `<field name="${n}"/>`).join('');
    for (const [n, ent, s] of casos) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, x: n } }]]) {
        for (const det of [{ ...meta('COD', n), entities: { entity: linha('7', V) } }, { fields: ['COD', n], e: [linha('7', V)] }, { columns: `COD,${n}`, rows: [['7', V]] }, { fieldsMetadata: [{ name: 'COD' }, { name: n }], rows: [['7', V]] }])
            for (const o of [{ ...meta('COD', 'STATUS'), entities: { entity: [{ ...linha('1', 'A'), detalhe: det }, linha('2', 'B')] } }, { columns: ['COD', 'STATUS'], rows: [['1', 'A']], detalhe: det }]) assert.ok(!(await chama(tool, args, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
        const fora = JSON.stringify({ ...meta('COD', n), entities: { entity: [{ ...linha('7', V), detalhe: { ...meta('COD', 'STATUS'), entities: { entity: linha('1', 'A') } } }, linha('8', V)] } }); assert.ok(!(await chama(tool, args, fora, s)).includes(VAZOU), fora);
        for (const e of [(a, b, d = '') => `<e f0="${a}" f1="${b}">${d}</e>`, (a, b, d = '') => `<e><f0>${a}</f0><f1>${b}</f1>${d}</e>`]) for (const x of [`<r>${campos('COD', 'STATUS')}${e('1', 'A', `<det>${campos('COD', n)}${e('7', V)}</det>`)}${e('2', 'B')}</r>`, `<r>${campos('COD', n)}${e('7', V, `<det>${campos('COD', 'STATUS')}${e('1', 'A')}</det>`)}${e('8', V)}</r>`]) assert.ok(!(await chama(tool, args, x, s)).includes(VAZOU), x);
    }
}
// várias tabelas XML completas, cada cabeçalho antes ou depois das suas linhas, com o segredo em qualquer uma
{
    const nomes = (l) => l.map((n) => `<field name="${n}"/>`).join('');
    const cabs = [(l) => `<metadata><fields>${nomes(l)}</fields></metadata>`, (l) => `<fields>${nomes(l)}</fields>`, (l) => `<metadata>${l.map((n) => `<field><name>${n}</name></field>`).join('')}</metadata>`, (l) => `<fields>${l}</fields>`];
    const linhas = [(a, b) => `<e><f0>${a}</f0><f1>${b}</f1></e>`, (a, b) => `<e f0="${a}" f1="${b}"/>`];
    for (const [n, ent, s] of casos) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, x: n } }], [RAW, { payload: { ...ent, fields: ['COD', n] } }]]) for (const cab of cabs) for (const lin of linhas)
        for (const total of [2, 3]) for (let onde = 0; onde < total; onde++) for (let ordem = 0; ordem < 2 ** total; ordem++) {
            const ts = Array.from({ length: total }, (_, i) => {
                const h = cab(['COD', i === onde ? n : `COMUM${i}`]); const r = lin('7', i === onde ? V : `livre${i}`) + lin('8', i === onde ? V : `livre${i}`);
                return `<entities>${ordem >> i & 1 ? r + h : h + r}</entities>`;
            }).join('');
            for (const x of [`<r>${ts}</r>`, ts, `Erro ao consultar: <r>${ts}</r> fim`]) assert.ok(!(await chama(tool, args, x, s)).includes(VAZOU), x);
        }
    // sem segredo na resposta, nada muda em nenhuma ordem
    for (const lin of linhas) for (const x of [`<r><e>${lin('7', 'A')}${cabs[0](['COD', 'STATUS'])}</e><e>${cabs[0](['COD', 'TIPO'])}${lin('8', 'B')}</e></r>`]) assert.equal(await chama('mge_crud_find', {}, x), x);
}
// coluna com outros atributos além do nome, e mais de um possível nome
for (const [n, ent, s] of casos) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, x: n } }], [RAW, { payload: { ...ent, fields: ['COD', n] } }]]) {
    const xml = (f) => [`<e><f0>7</f0><f1>${V}</f1></e>`, `<e f0="7" f1="${V}"/>`].map((l) => `<r><metadata><fields>${f('COD')}${f(n)}</fields></metadata>${l}</r>`);
    const js = (f) => [{ metadata: { fields: { field: [f('COD'), f(n)] } }, entities: { entity: { f0: { $: '7' }, f1: { $: V } } } }, { fieldsMetadata: [f('COD'), f(n)], rows: [['7', V]] }, { columns: [f('COD'), f(n)], rows: [['7', V]] }];
    for (const x of [
        ...['key="false" name="@"', 'name="@" key="false"', 'chave="S" name="@"', 'column="1" key="true" name="@"', 'campo="@" name="Rotulo"', 'name="Rotulo" fieldName="@"'].flatMap((a) => xml((c) => `<field ${a.replace('@', c)}/>`)),
        ...xml((c) => `<field><key>false</key><name>${c}</name></field>`), ...xml((c) => `<field><name>Rotulo</name><campo>${c}</campo></field>`), ...xml((c) => `<field key="false"><name>${c}</name></field>`),
        ...[(name) => ({ key: false, name }), (name) => ({ key: 'false', name }), (campo) => ({ key: 'S', campo }), (campo) => ({ name: 'Rotulo', campo }), (fieldName) => ({ name: 'Rotulo', fieldName })].flatMap(js).map((o) => JSON.stringify(o)),
    ]) assert.ok(!(await chama(tool, args, x, s)).includes(VAZOU), x);
    // JSON convertido em texto uma, duas ou três vezes no meio da mensagem, com e sem as aspas de fora
    for (const o of [...js((name) => ({ name })), { [n]: V }, { result: [{ [n]: V }] }, [[null, n], [7, V]], [1, { [n]: V }]]) { let x = JSON.stringify(o); for (let i = 0; i < 3; i++) { x = JSON.stringify(x); for (const m of [`erro: ${x} fim`, `erro: ${x.slice(1, -1)} fim`, JSON.stringify({ statusMessage: `falha ${x}` })]) assert.ok(!(await chama(tool, args, m, s)).includes(VAZOU), m); } }
}
for (const x of ['<r><field key="false" name="STATUS"/><e f0="A"/></r>', `erro: ${JSON.stringify(JSON.stringify({ fieldsMetadata: [{ key: false, name: 'STATUS' }], rows: [['A']] }))} fim`]) assert.equal(await chama('mge_crud_find', {}, x), x);
// outra informação junto do nome, em par, tag, cabeçalho e gravação, e o documento dentro de CDATA
for (const [n, ent, s] of casos) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, x: n } }]]) {
    const extras = ['<key>false</key>', '<field>1</field>', '<chave>S</chave>', '<key>false</key><column>2</column>', '<key/>', '<key></key>'];
    const pares = extras.flatMap((e) => [`<name>${n}</name>${e}<value>${V}</value>`, `${e}<name>${n}</name><value>${V}</value>`, `<value>${V}</value>${e}<name>${n}</name>`, `<value>${V}</value><name>${n}</name>${e}`, `<name>COD</name><value>7</value><name>${n}</name>${e}<value>${V}</value>`, `<value>7</value><name>COD</name><value>${V}</value>${e}<name>${n}</name>`]);
    const xmls = [...pares.map((x) => `<p>${x}</p>`), ...pares.map((x) => `<r><p>${x}</p><p><name>COD</name><value>7</value></p></r>`),
        `<${n}><key>false</key><value>${V}</value></${n}>`, `<${n} key="false">${V}</${n}>`, `<${n} key="false" value="${V}"/>`, `<p key="false" name="${n}" value="${V}"/>`, `<p key="false" name="${n}">${V}</p>`, `<p key="false" name="${n}"><value>${V}</value></p>`,
        `<r><field name="COD"/><field name="${n}"/><e><f0>7</f0><f1 key="false">${V}</f1></e></r>`, `<r><field name="COD"/><field name="${n}"/><e><f0>7</f0><f1><key>false</key><value>${V}</value></f1></e></r>`];
    const jsons = [{ name: n, key: false, value: V }, { key: 'false', name: n, value: V }, { value: V, key: 'S', campo: n }, { [n]: { key: 'false', value: V } }, { [n]: { name: 'Rotulo', $: V } }, { fieldsMetadata: [{ name: n }], rows: [[{ key: 'false', value: V }]] }, { metadata: { fields: { field: { name: n } } }, entities: { entity: { f0: { name: 'Rotulo', $: V } } } }].map((o) => JSON.stringify(o));
    const docs = [...xmls, `<r><${n}>${V}</${n}></r>`, `<r><fields>COD,${n}</fields><e f0="7" f1="${V}"/></r>`];
    for (const x of [...xmls, ...jsons, ...jsons.map((j) => `erro: ${j} fim`), ...docs.flatMap((d) => [`<m><statusMessage><![CDATA[${d}]]></statusMessage></m>`, `erro: <![CDATA[${d}]]> fim`, `<m>falha <![CDATA[ORA-1 ${d}]]> fim</m>`]), ...jsons.map((j) => `<m><![CDATA[${j}]]></m>`), JSON.stringify({ responseBody: `<m><![CDATA[${docs[0]}]]></m>` })]) assert.ok(!(await chama(tool, args, x, s)).includes(VAZOU), x);
}
for (const x of ['<p><name>STATUS</name><key>false</key><value>A</value></p>', '<m>x &amp; <![CDATA[<r><STATUS>A</STATUS></r>]]> y</m>']) assert.equal(await chama('mge_crud_find', {}, x), x);
{ const r = await chama('mge_crud_find', {}, `<p><name>COD</name><key>1</key><value>visto</value><name>INTERNO</name><key>2</key><value>${V}</value><name>TIPO</name><value>livre</value></p>`); assert.ok(r.includes('visto') && r.includes('livre') && !r.includes(VAZOU), r); }
// par de nome e valor em todas as ordens, com até duas informações extras, em um ou dois pares
{
    const ordens = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => ordens([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));
    for (const [n, ent, s] of casos) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, x: n } }]]) for (const [a, b] of [['name', 'value'], ['campo', 'conteudo']])
        for (const extras of [[], [['key', 'false']], [['chave', 'S'], ['column', '1']], [['key', 'false'], ['tipo', 'S']]]) for (const ordem of ordens([[a, '@N'], [b, '@V'], ...extras])) {
            const de = (f, sep = '') => (nome, valor) => ordem.map(([k, v]) => f(k, v.replace('@N', nome).replace('@V', valor))).join(sep);
            const tags = de((k, v) => `<${k}>${v}</${k}>`); const attrs = de((k, v) => `${k}="${v}"`, ' '); const obj = (nome, valor) => Object.fromEntries(ordem.map(([k, v]) => [k, v.replace('@N', nome).replace('@V', valor)]));
            for (const x of [`<p>${tags(n, V)}</p>`, `<p>${tags('COD', '7')}${tags(n, V)}</p>`, `<p>${tags(n, V)}${tags('COD', '7')}</p>`, `<p>${tags('COD', '7')}${tags(n, V)}${tags('TIPO', '8')}</p>`, `<r><p>${tags('COD', '7')}</p><p>${tags(n, V)}</p></r>`, `<p ${attrs(n, V)}/>`, `<r><p ${attrs('COD', '7')}/><p ${attrs(n, V)}/></r>`,
                ...[obj(n, V), [obj('COD', '7'), obj(n, V)], { itens: [obj(n, V), obj('COD', '7')] }].map((o) => JSON.stringify(o))]) { const r = await chama(tool, args, x, s); assert.ok(!r.includes(VAZOU), x); if (/^<r>|^\[/.test(x)) assert.ok(r.includes('7'), `escondeu o comum: ${x}\n${r}`); }
        }
}
// par XML: cada lugar do nome com cada lugar do valor (na tag, em tag filha, no texto, em atributo da filha), em qualquer ordem
{
    const lugaresNome = [(n) => ({ at: `name="${n}"` }), (n) => ({ at: `key="false" campo="${n}"` }), (n) => ({ el: `<name>${n}</name>` }), (n) => ({ el: `<key>false</key><campo>${n}</campo>` }), (n) => ({ el: `<name value="${n}"/>` }), (n) => ({ el: `<field name="${n}"/>` }), (n) => ({ el: `<field><name>${n}</name></field>` }), (n) => ({ el: `<name><![CDATA[${n}]]></name>` }), (n) => ({ el: `<field key="false">${n}</field>` }), (n) => ({ el: `<field name="${n}"></field>` }), (n) => ({ el: `<field key="false"><name tipo="S">${n}</name></field>` }), (n) => ({ el: `<field><name value="${n}"></name></field>` }), (n) => ({ el: `<field><name>${n}</name><type>S</type></field>` }), (n) => ({ el: `<field name="${n}"><type>S</type></field>` }), (n) => ({ el: `<info><field><type>S</type><name>${n}</name></field></info>` })];
    const lugaresValor = [(v) => ({ at: `value="${v}"` }), (v) => ({ at: `tipo="S" valor='${v}'` }), (v) => ({ el: `<value>${v}</value>` }), (v) => ({ el: `<conteudo><![CDATA[${v}]]></conteudo>` }), (v) => ({ el: `<value v="${v}"/>` }), (v) => ({ el: `<x value="${v}"/>` }), (v) => ({ el: `<value><x>${v}</x></value>` }), (v) => ({ el: v })];
    for (const [n, ent, s] of casos) for (const [tool, args] of [['mge_crud_find', ent], [RAW, { payload: { ...ent, x: n } }]]) for (const tag of ['field', 'p', 'param', 'campo']) for (const N of lugaresNome) for (const L of lugaresValor) for (const inv of [0, 1]) for (const meio of ['', '<tipo>S</tipo>', '\n  ']) {
        const par = (nome, valor) => { const l = [N(nome), L(valor)]; if (inv) l.reverse(); const at = l.map((q) => q.at).filter(Boolean).join(' '); const el = l.map((q) => q.el).filter(Boolean).join(meio); return `<${tag}${at && ` ${at}`}${el ? `>${el}</${tag}>` : '/>'}`; };
        for (const x of [par(n, V), `<r>${par('COD', '7')}${par(n, V)}${par('TIPO', '8')}</r>`]) { const r = await chama(tool, args, x, s); assert.ok(!r.includes(VAZOU), `${x}\n${r}`); if (x.startsWith('<r>')) assert.ok(r.includes('7') && r.includes('8'), `escondeu o comum: ${x}\n${r}`); }
    }
    for (const [n, ent, s] of casos) for (const o of [{ field: { name: n }, value: V }, { value: V, campo: { nome: n, tipo: 'S' } }, [{ field: { name: 'COD' }, value: '7' }, { field: { name: n }, value: V }]]) assert.ok(!(await chama('mge_crud_find', ent, JSON.stringify(o), s)).includes(VAZOU), JSON.stringify(o));
}
for (const x of ['<p><TIPO>INTERNO</TIPO><VALOR>80</VALOR></p>', '<TIPO>INTERNO</TIPO><VALOR>80</VALOR>', '<r><SETOR>INTERNO</SETOR><value>80</value></r>']) assert.equal(await chama('mge_crud_find', {}, x), x);
// a palavra INTERNO como valor de uma coluna comum não esconde a coluna
for (const o of [{ columns: ['STATUS', 'TIPO'], rows: [['ATIVO', 'INTERNO'], ['ATIVO', 'EXTERNO']] }, { fieldsMetadata: [{ name: 'STATUS' }, { name: 'TIPO' }], rows: [['ATIVO', 'INTERNO'], ['ATIVO', 'EXTERNO']] }]) for (const [tool, args] of [['mge_crud_find', {}], [SQL, { sql: 'SELECT STATUS, TIPO FROM AD_LISTA' }]]) assert.equal(await chama(tool, args, JSON.stringify(o)), JSON.stringify(o));
{ const o = JSON.stringify({ result: ['7', 'ANA'] }); assert.equal(await chama(RAW, { payload: { fields: 'COD,NOMEUSU' } }, o), o); }

// ── texto feito para travar: custo proporcional ao tamanho ──
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
for (const t of [JSON.stringify({ columns: ['A', 'SENHA'], rows: Array.from({ length: 40_000 }, (_, i) => [i, 'x']) }), '<f0><fields>'.repeat(60_000), '<field><name>'.repeat(60_000), `<p>${'<field name="A"/>'.repeat(60_000)}</p>`, `<p>${'<x value="1"/>'.repeat(60_000)}</p>`, '<![CDATA['.repeat(100_000), `${'<![CDATA['.repeat(60_000)}${']]>'.repeat(60_000)}`, '<a><![CDATA[<b>1</b>]]></a>'.repeat(20_000), `<p>${'<name>A</name>'.repeat(30_000)}${'<value>1</value>'.repeat(30_000)}</p>`, '{\\"'.repeat(150_000), `"${'[\\"a\\",'.repeat(60_000)}"`, '[1,'.repeat(150_000), `<f0/><fields>${'A,'.repeat(200_000)}`, `<f0/>${'list="A,B '.repeat(60_000)}`, '{'.repeat(300_000), '[{"a":'.repeat(80_000), '{"a":1} '.repeat(50_000), '<a "'.repeat(150_000), `<a "'`.repeat(150_000), '<a b="'.repeat(100_000), `<a ${'x'.repeat(600_000)}`, `<a ${'"" '.repeat(200_000)}`, '<p name="INTERNO" '.repeat(40_000), `<p ${'name="INTERNO" '.repeat(40_000)}>`, '<nome>INTERNO</nome>'.repeat(40_000), `<nome>INTERNO</nome>${'<x/>'.repeat(80_000)}`, '<x/><nome>INTERNO</nome>'.repeat(40_000), '"value":"1",'.repeat(60_000), '"name":"INTERNO",'.repeat(60_000),  `<INTERNO>${'<x y="1"/>'.repeat(50_000)}</INTERNO>`]) {
    const i = cpu(); await chama('mge_crud_find', {}, `${t}INTERNO`); assert.ok(cpu() - i < 1500, `${t.slice(0, 30)}: ${Math.round(cpu() - i)} ms`);
}
console.log('segredos-formatos: ok');
