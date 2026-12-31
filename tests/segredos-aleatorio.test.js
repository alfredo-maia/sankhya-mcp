// Issue #204: respostas aleatórias (semente fixa; outra: node tests/segredos-aleatorio.test.js 123 20) em que o segredo SEMPRE é identificável (nome, posição pedida) ou o pedido o cita.
import assert from 'node:assert/strict';
import { comProtecao } from '../core/protecao-dados.js';

const V = 'valor-ficticio-9'; const w = new WeakSet();
let seed = Number(process.argv[2] ?? 204); const segundos = Number(process.argv[3] ?? 0); const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; const um = (a) => a[Math.floor(R() * a.length)]; const talvez = (p) => R() < p;
const c = async (name, args, t, s) => (await comProtecao({ currentFeatures: () => ({ security: s }), maskOn: () => false }, { params: { name, arguments: args } }, async () => ({ content: [{ type: 'text', text: t }] }), (x) => ({ content: [{ type: 'text', text: x }] }), w)).content[0].text;
const casos = [['INTERNO', {}, {}], ['SENHA', {}, { mascararDados: true }], ['TEXTO', { entityName: 'ParametroSistema' }, {}], ['TELEFONE', {}, { mascararDados: true }]];
const cel = (v) => um([() => v, () => ({ $: v }), () => ({ value: v }), () => [v], () => `a ${v}`, () => ({ VALOR: v }), () => ({ type: 'S', value: v }), () => ({ $: v, scale: 2, type: 'I' }), () => ({ tipo: 'S', valor: { $: v } }), () => [{ type: 'S', value: v }]])();
const txt = (v) => um([() => v, () => `<![CDATA[${v}]]>`, () => ` ${v} `, () => `<!--x-->${v}`, () => `<value>${v}</value>`, () => `<![CDATA[a>]]>${v}`])();
const ruidoX = () => um(['', '', '<q/>', '<z a="b>c"/>', '<!-- n -->', '<w>1</w>', '\n', '<k><l>2</l></k>']);
const N = () => um(['nome', 'name', 'NOME', 'campo', 'fieldName']), VL = () => um(['valor', 'value', 'VALUE', 'conteudo']);
const doc = (n, js, cols) => { // cols: [[nome, valor]]
  if (js) return JSON.stringify(um([() => ({ fieldsMetadata: cols.map(([k]) => ({ name: k })), rows: [cols.map(([, v]) => cel(v))] }), () => Object.fromEntries(cols.map(([k, v]) => [k, cel(v)])), () => cols.map(([k, v]) => ({ [N()]: k, [VL()]: v, ...(talvez(.3) ? { tipo: 'S' } : {}) })), () => ({ metadata: { fields: { field: cols.map(([k]) => ({ name: k })) } }, entities: { entity: um([(x) => x, (x) => [x]])(Object.fromEntries(cols.map(([, v], i) => [`f${i}`, cel(v)]))) } })])());
  const inv = talvez(.5), a = N(), b = VL();
  return `<r>${um([() => cols.map(([k, v]) => `<${k}${talvez(.3) ? ' t="S"' : ''}>${txt(v)}</${k}>${ruidoX()}`).join(''), () => cols.map(([k, v]) => { const x = [`<${a}>${k}</${a}>`, `<${b}>${txt(v)}</${b}>`]; return (inv ? x.reverse() : x).join(ruidoX()); }).join(ruidoX()), () => cols.map(([k, v]) => `<c ${inv ? `${b}="${v}" ${a}="${k}"` : `${a}="${k}" ${b}='${v}'`}/>`).join(ruidoX()), () => cols.map(([k]) => `<field name="${k}"/>`).join('') + ruidoX() + `<e>${cols.map(([, v], i) => `<f${i}>${txt(v)}</f${i}>`).join(ruidoX())}</e>`, () => `<e ${cols.map(([k, v]) => `${k}="${v}"`).join(' ')}/>`, () => cols.map(([k, v]) => `<p ${a}="${k}">${txt(v)}</p>`).join(ruidoX())])()}</r>`; };
const nus = (js, cols) => (js ? JSON.stringify(um([() => ({ result: cols.map(([, v]) => cel(v)) }), () => ({ rows: [cols.map(([, v]) => cel(v))] }), () => ({ fieldsMetadata: [], rows: [cols.map(([, v]) => cel(v))] }), () => cols.map(([, v]) => cel(v)), () => ({ e: Object.fromEntries(cols.map(([, v], i) => [`f${i}`, cel(v)])) })])()) : `<e>${cols.map(([, v], i) => `<f${i}>${txt(v)}</f${i}>`).join(ruidoX())}</e>`);
const falhas = new Map(); let n = 0; const fim = Date.now() + segundos * 1000;
while (n < 8000 || Date.now() < fim) { n++;
  const [k, args, s] = um(casos); const cols = Array.from({ length: 2 + Math.floor(R() * 4) }, (_, i) => [`COD${i}`, `7${i}`]); cols[Math.floor(R() * cols.length)] = [k, V]; if (talvez(.2)) cols.push([k, V]);
  const js = talvez(.5), nu = talvez(.4); let t = nu ? nus(js, cols) : doc(k, js, cols); if (talvez(.25)) t = JSON.stringify({ responseBody: t }); if (!nu && talvez(.1)) t = `erro: ${t} fim`;
  const [tool, a] = nu ? ['mge_generic_raw_service', { payload: { ...args, [um(['fields', 'colunas'])]: um([(x) => x.join(','), (x) => x])(cols.map(([x]) => x)) } }] : ['mge_crud_find', args];
  let r; try { r = await c(tool, a, t, s); } catch (e) { r = `ERRO ${e.message} ficticio`; }
  if (r.includes('ficticio')) { const ch = `${k} ${nu ? 'nu' : 'nome'} ${js ? 'json' : 'xml'}`; const v = falhas.get(ch) ?? [0, '']; if (!v[1] || t.length < v[1].length) v[1] = `${t}\n     pedido ${JSON.stringify(a)}\n     -> ${r}`; v[0]++; falhas.set(ch, v); }
  // quebrado de propósito: não pode dar erro
  const p = Math.floor(R() * t.length); for (const q of [t.slice(0, p), t.slice(p), t.slice(0, p) + um(['<', '>', '"', '</', '<nome><valor/></nome>', '{', ']]>']) + t.slice(p)]) try { await c(tool, a, q, s); } catch (e) { falhas.set(`ERRO ${e.message}`, [1, q]); }
}
assert.equal(falhas.size, 0, [...falhas].map(([k, [q, t]]) => `${k} x${q}: ${t}`.slice(0, 700)).join('\n'));
console.log(`segredos-aleatorio: ok (${n} respostas)`);
