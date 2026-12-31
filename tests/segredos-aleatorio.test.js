// Issue #204: respostas aleatórias (semente fixa; outra: node tests/segredos-aleatorio.test.js 123 20) em que o segredo SEMPRE é identificável (nome, posição pedida) ou o pedido o cita.
import assert from 'node:assert/strict';
import { comProtecao } from '../core/protecao-dados.js';

const V = 'valor-ficticio-9'; const w = new WeakSet();
let seed = Number(process.argv[2] ?? 204); const segundos = Number(process.argv[3] ?? 0); const R = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; const um = (a) => a[Math.floor(R() * a.length)]; const talvez = (p) => R() < p;
const c = async (name, args, t, s) => (await comProtecao({ currentFeatures: () => ({ security: s }), maskOn: () => false }, { params: { name, arguments: args } }, async () => ({ content: [{ type: 'text', text: t }] }), (x) => ({ content: [{ type: 'text', text: x }] }), w)).content[0].text;
const casos = [['INTERNO', {}, {}], ['SENHA', {}, { mascararDados: true }], ['TEXTO', { entityName: 'ParametroSistema' }, {}], ['TELEFONE', {}, { mascararDados: true }]];
const linhas = (f) => Array.from({ length: 1 + Math.floor(R() * 4) }, f);
const cel = (v) => um([() => v, () => ({ $: v }), () => ({ value: v }), () => [v], () => `a ${v}`, () => ({ VALOR: v }), () => ({ type: 'S', value: v }), () => ({ $: v, scale: 2, type: 'I' }), () => ({ tipo: 'S', valor: { $: v } }), () => [{ type: 'S', value: v }], () => ({ type: 'S', conteudoBruto: v })])();
const txt = (v) => um([() => v, () => `<![CDATA[${v}]]>`, () => ` ${v} `, () => `<!--x-->${v}`, () => `<value>${v}</value>`, () => `<![CDATA[a>]]>${v}`])();
const ruidoX = () => um(['', '', '<q/>', '<z a="b>c"/>', '<!-- n -->', '<w>1</w>', '\n', '<k><l>2</l></k>']);
const N = () => um(['nome', 'name', 'NOME', 'campo', 'fieldName']), VL = () => um(['valor', 'value', 'VALUE', 'conteudo']);
const doc = (n, js, cols) => { // cols: [[nome, valor]]
  // coluna comum pode vir sem nome; a protegida, não
  const nomes = cols.map(([k]) => (k !== n && talvez(.15) ? null : k));
  const cab = () => um([() => nomes, () => nomes.map((k) => k ?? '').join(um([',', ', ', ';', ',\n        ', ' ,\t', '\r\n    , '])), () => nomes.map((k) => (k === null ? um([{}, null, { name: '' }]) : { name: k })), () => nomes.map((k) => ({ campo: k, tipo: 'S' }))])(); const H = um(['fields', 'columns', 'colunas', 'campos', 'headers', 'cabecalho']);
  const dados = () => cols.map(([, v]) => cel(v)); const comCab = [() => ({ [H]: cab(), values: dados() }), () => ({ [H]: cab(), rows: linhas(dados) }), () => ({ data: linhas(dados), [H]: cab() }), () => [...(talvez(.2) ? [['RELATORIO']] : []), nomes, ...linhas(dados)], () => [Object.fromEntries(nomes.map((k, i) => [`f${i}`, k])), ...linhas(() => Object.fromEntries(cols.map(([, v], i) => [`f${i}`, cel(v)])))], () => ({ meta: { [H]: cab() }, r: { itens: linhas(dados) } }), () => ({ [H]: cab(), e: linhas(() => Object.fromEntries(cols.map(([, v], i) => [`f${i}`, cel(v)]))) })];
  if (js) return JSON.stringify(um([...comCab, () => ({ fieldsMetadata: nomes.map((k) => ({ name: k })), rows: linhas(() => cols.map(([, v]) => cel(v))) }), () => linhas(() => Object.fromEntries(cols.map(([k, v]) => [k, cel(v)]))), () => cols.map(([k, v]) => ({ [N()]: k, [VL()]: v, ...(talvez(.3) ? { tipo: 'S' } : {}) })), () => ({ metadata: { fields: { field: nomes.map((k) => (k === null ? {} : { name: k })) } }, entities: { entity: um([(f) => f(), (f) => linhas(f)])(() => Object.fromEntries(cols.map(([, v], i) => [`f${i}`, cel(v)]))) } })])());
  const inv = talvez(.5), a = N(), b = VL();
  const posicoes = () => talvez(.4) ? linhas(() => `<e ${cols.map(([, v], i) => { const q = um(['"', "'"]); return `f${i}=${q}${v}${q}`; }).join(' ')}/>`).join('') : linhas(() => `<e>${cols.map(([, v], i) => `<f${i}>${txt(v)}</f${i}>`).join(ruidoX())}</e>`).join(''); const lista = nomes.map((k) => k ?? '').join(um([',', ', ', ';', ',\n        ', ' ,\t', '\r\n    , ']));
  return `<r>${um([() => `<fieldset list="${lista}"/>${posicoes()}`, () => `<${H}>${lista}</${H}>${posicoes()}`, () => cols.map(([k, v]) => `<${k}${talvez(.3) ? ' t="S"' : ''}>${txt(v)}</${k}>${ruidoX()}`).join(''), () => cols.map(([k, v]) => { const x = [`<${a}>${k}</${a}>`, `<${b}>${txt(v)}</${b}>`]; return (inv ? x.reverse() : x).join(ruidoX()); }).join(ruidoX()), () => cols.map(([k, v]) => `<c ${inv ? `${b}="${v}" ${a}="${k}"` : `${a}="${k}" ${b}='${v}'`}/>`).join(ruidoX()), () => nomes.map((k) => (k === null ? '<field/>' : `<field name="${k}"/>`)).join('') + ruidoX() + posicoes(), () => nomes.map((k) => (k === null ? '<field/>' : `<field name="${k}"/>`)).join('') + ruidoX() + linhas(() => `<e>${cols.map(([, v], i) => `<f${i}>${txt(v)}</f${i}>`).join(ruidoX())}</e>`).join(''), () => `<e ${cols.map(([k, v]) => `${k}="${v}"`).join(' ')}/>`, () => cols.map(([k, v]) => `<p ${a}="${k}">${txt(v)}</p>`).join(ruidoX())])()}</r>`; };
const nus = (js, cols) => (js ? JSON.stringify(um([() => ({ result: cols.map(([, v]) => cel(v)) }), () => ({ rows: [cols.map(([, v]) => cel(v))] }), () => ({ fieldsMetadata: [], rows: [cols.map(([, v]) => cel(v))] }), () => cols.map(([, v]) => cel(v)), () => ({ e: Object.fromEntries(cols.map(([, v], i) => [`f${i}`, cel(v)])) })])()) : `<e>${cols.map(([, v], i) => `<f${i}>${txt(v)}</f${i}>`).join(ruidoX())}</e>`);
// atributo que não é nome nem valor do par, ou um segundo nome que não é de campo
const extra = () => um(['', '', ' key="false"', ' tipo="S"', ' chave="S" ordem="1"', ' field=""', '\n   column = "2"']);
const fechar = (tag, at, dentro) => (dentro ? `<${tag}${at}>${dentro}</${tag}>` : um([`<${tag}${at}/>`, `<${tag}${at}></${tag}>`, `<${tag}${at} />`]));
const T = (x) => um([x, x, ` ${x} `, `<![CDATA[${x}]]>`, `<!--c-->${x}`]);
const ruidoSolto = () => um(['', '', '<type>S</type>', '<tipo ordem="1">S</tipo>', '<q/>', '<descricao>Rotulo</descricao><type>S</type>']);
const junto = (...l) => l.filter(Boolean).sort(() => R() - .5).join(um(['', '\n  ']));
const nomeSolto = (c, f = um([1, 2, 3, 4, 5, 6])) => { const e = [extra(), ` name="${c}"`]; const at = um([e[0] + e[1], e[1] + e[0]]); return f === 1 ? fechar('field', at, ruidoSolto()) : f === 2 ? fechar('field', extra(), T(c)) : f === 3 ? fechar('field', extra(), junto(fechar('name', extra(), T(c)), ruidoSolto())) : f === 4 ? fechar('field', extra(), junto(fechar('name', um([e[0], '']) + e[1].replace('name', 'value'), ''), ruidoSolto())) : f === 5 ? fechar('name', extra(), T(c)) : fechar('info', '', fechar('field', extra(), junto(fechar('name', '', T(c)), ruidoSolto()))); };
const valorSolto = (v) => um([() => fechar('value', extra(), T(v)), () => fechar('conteudo', extra(), T(v)), () => fechar('x', extra().replace(/(key|chave|field|column)/g, 'z$1') + ` value="${v}"`, ''), () => fechar('value', `${extra()} v="${v}"`, ''), () => fechar('value', extra(), `<x>${T(v)}</x>`), () => fechar('dados', '', junto(fechar('value', '', T(v)), ruidoSolto()))])();
const parSolto = (c, v) => { const tag = um(['p', 'param', 'field', 'campo']); const nAt = talvez(.3), vAt = talvez(.3); const at = [nAt ? ` ${um(['name', 'campo', 'NOME'])}="${c}"` : '', vAt ? ` ${um(['value', 'valor'])}="${v}"` : '', extra().replace(/value|name/g, 'z')].sort(() => R() - .5).join('');
  const dentro = [nAt ? '' : nomeSolto(c), vAt ? '' : valorSolto(v), um(['', '<tipo>S</tipo>', '<q/>'])].filter(Boolean).sort(() => R() - .5).join(um(['', '\n  '])); return fechar(tag, at, dentro); };
const misturar = (l) => Object.fromEntries(l.sort(() => R() - .5));
const extraJ = () => um([[], [], [['key', false]], [['key', 'false']], [['tipo', 'S'], ['chave', 'S']], [['field', '']], [['column', 2]], [['ordem', { $: '1' }]]]);
const nomeJ = (c) => um([c, c, ` ${c} `, { $: c }]);
const colunaJ = (c) => um([() => misturar([[um(['name', 'campo', 'fieldName']), nomeJ(c)], ...extraJ()]), () => ({ name: c }), () => c])();
const falhas = new Map(); const distintas = new Set(); let n = 0; const fim = Date.now() + segundos * 1000;
while (n < 8000 || Date.now() < fim) { n++;
  const [k, args, s] = um(casos); const cols = Array.from({ length: 1 + Math.floor(R() * 5) }, (_, i) => [`COD${i}`, `7${i}`]); cols[Math.floor(R() * cols.length)] = [k, V]; if (talvez(.2)) cols.push([k, V]);
  const js = talvez(.5), nu = talvez(.4); let t = nu ? nus(js, cols) : doc(k, js, cols);
  if (!nu && talvez(.2)) t = js ? t.replace(/"f(\d+)":/g, '"F$1":') : t.replace(/<(\/?)f(\d+)>/g, '<$1F$2>');
  if (!nu && !js && talvez(.3)) t = t.replace(/<field name="([^"]*)"\/>/g, um(['<field><name>$1</name></field>', '<field>$1</field>', '<field><name><![CDATA[$1]]></name><type>S</type></field>']));
  if (!nu && js && talvez(.2)) t = t.replaceAll('"COD0"', '"Código"');
  if (!nu && !js && talvez(.2)) t = t.replaceAll('<field name="', um(['<field\n        name = "', '<field type="S"  name="', '<metadado:field name="']));
  // par XML com outra informação junto do nome, e a resposta inteira dentro de CDATA
  if (!nu && !js && talvez(.4) && !/<f\d|\sf\d+=/i.test(t)) t = t.replace(new RegExp(`(<(\\w+)>(?:${k}|COD\\d)</\\2>)`, 'g'), um(['$1<key>false</key>', '<chave>S</chave>$1', '$1<field>1</field>']));
  if (!nu && !js && talvez(.15) && !t.includes('CDATA')) t = `<m><![CDATA[${t}]]></m>`;
  // pares na mesma tag, com os elementos em qualquer ordem
  if (!nu && !js && talvez(.1)) { const o = ['n', 'v', ...um([[], ['k'], ['k', 'c']])].sort(() => R() - .5); t = `<r><p>${cols.map(([c, v]) => o.map((q) => ({ n: `<name>${c}</name>`, v: `<value>${v}</value>`, k: '<key>false</key>', c: '<column>1</column>' })[q]).join('')).join(talvez(.5) ? '' : '</p><p>')}</p></r>`; }
  // par ou cabeçalho montado ao acaso: atributo extra em qualquer tag, fechamento, ordem e lugar quaisquer
  if (!nu && !js && talvez(.3)) t = talvez(.6) ? `<r>${cols.map(([c, v]) => parSolto(c, v)).join(um(['', '\n', '<q/>']))}</r>` : (() => { const f = um([1, 2, 3, 4]); return `<r><metadata><fields>${cols.map(([c]) => nomeSolto(c, f)).join(um(['', '\n  ']))}</fields></metadata>${linhas(() => `<e>${cols.map(([, v], q) => `<f${q}${extra()}>${v}</f${q}>`).join('')}</e>`).join('')}</r>`; })();
  // o mesmo em JSON: propriedades extras, ordem, embrulho e lugar quaisquer
  if (!nu && js && talvez(.3)) t = JSON.stringify(um([
    () => um([(l) => l, (l) => ({ itens: l }), (l) => ({ result: { param: l } }), (l) => (l.length === 1 ? l[0] : l)])(cols.map(([c, v]) => misturar([[um(['name', 'nome', 'campo', 'fieldName']), nomeJ(c)], [VL(), cel(v)], ...extraJ()]))),
    () => misturar([['metadata', { fields: { field: cols.length === 1 && talvez(.5) ? colunaJ(cols[0][0]) : cols.map(([c]) => colunaJ(c)) } }], [um(['entity', 'entities', 'rows']), linhas(() => misturar([...cols.map(([, v], q) => [`f${q}`, cel(v)]), ...extraJ()]))], ...extraJ()]),
    () => misturar([['fieldsMetadata', cols.map(([c]) => colunaJ(c))], ['rows', linhas(() => cols.map(([, v]) => cel(v)))], ...extraJ()]),
    () => ({ entidade: misturar([...cols.map(([c, v]) => [um([c, `Usuario.${c}`]), cel(v)]), ...extraJ()]) }),
  ])());
  // coluna do cabeçalho com outros atributos antes ou depois do nome
  if (!nu && talvez(.2)) t = js ? t.replace(/\{"name":("[^"]*"|null)\}/g, um(['{"key":false,"name":$1}', '{"name":$1,"key":"N"}', '{"name":"Rotulo","campo":$1}'])) : t.replace(/<field name="([^"]*)"/g, um(['<field key="false" name="$1"', '<field name="$1" chave="S"', '<field name="Rotulo" campo="$1"']));
  // cada tabela com o cabeçalho antes ou depois das suas linhas
  if (!nu && !js && talvez(.25)) { const qual = Math.floor(R() * 3); t = `<r>${[0, 1, 2].map((q) => {
    const cs = q === qual ? cols : cols.map(([, ], i) => [`COMUM${q}${i}`, `4${i}`]); const cab = `<metadata><fields>${cs.map(([c]) => `<field name="${c}"/>`).join('')}</fields></metadata>`;
    const ls = Array.from({ length: um([1, 2]) }, () => `<e>${cs.map(([, v], i) => `<f${i}>${txt(v)}</f${i}>`).join('')}</e>`).join(''); return `<entities>${talvez(.5) ? ls + cab : cab + ls}</entities>`; }).join('')}</r>`; }
  // tag com o caminho da entidade (<Usuario.SENHA>), e outra palavra para a coluna do cabeçalho
  if (!nu && !js && talvez(.2)) t = t.replace(new RegExp(`(</?)(${k}|COD\\d)(?=[\\s/>])`, 'g'), `$1${um(['Usuario.', 'Usuario_', 'Usuario-x.', 'Usuário.'])}$2`);
  if (!nu && !js && talvez(.25)) t = t.replace(/<(\/?)field(?=[\s/>])/g, `<$1${um(['column', 'coluna', 'campo', 'col', 'COLUMN'])}`);
  // prefixo de namespace em qualquer tag, e nas posições em atributo
  if (!nu && !js && talvez(.25)) t = t.replace(/<(\/?)([A-Za-z]\w*)(?=[\s/>])/g, talvez(.5) ? '<$1s:$2' : (m, b, n) => (/^f\d/i.test(n) ? `<${b}s:${n}` : m)).replace(/ f(\d+)=/g, um([' f$1=', ' s:f$1=', '\n   f$1 = ']));
  // a resposta inteira dentro de uma linha de outra tabela, com cabeçalho próprio
  if (!nu && js && talvez(.2)) t = JSON.stringify({ metadata: { fields: { field: [{ name: 'COD5' }, { name: 'COD6' }, { name: 'COD7' }] } }, entities: { entity: [{ f0: '1', f1: '2', detalhe: JSON.parse(t) }, { f0: '3', f1: '4', f2: '5' }] } });
  // tabela sem linhas antes da que tem dados
  if (!nu && !js && talvez(.3) && t.startsWith('<r>')) { const vazia = cols.toSorted(() => R() - .5).map(([k]) => `<field name="${k}"/>`).join(''); t = um([() => `<r>${vazia}</r>${t}`, () => `<z><r>${vazia}<rows/></r>${t}</z>`, () => `<r>${vazia}<rows/>${t.slice(3)}`])(); }
  // duas ou três respostas juntas, cada uma na sua ordem
  if (!nu && talvez(.3)) { const mais = Array.from({ length: um([1, 2]) }, () => doc(k, js, cols.toSorted(() => R() - .5))); t = js ? JSON.stringify([t, ...mais].map((x) => JSON.parse(x))) : um([(x) => x.join(''), (x) => `<z>${x.join('<w/>')}</z>`])([t, ...mais]); }
  if (talvez(.25)) t = JSON.stringify({ responseBody: t }); if (!nu && talvez(.1)) t = `erro: ${js && talvez(.4) ? JSON.stringify(talvez(.5) ? JSON.stringify(t) : t) : t} fim`;
  const pedidoFora = !nu && talvez(.5) ? cols.map(([x]) => x).sort(() => R() - .5) : null;
  const [tool, a] = nu || pedidoFora ? ['mge_generic_raw_service', { payload: { ...args, [um(k === 'TELEFONE' ? ['fields', 'colunas'] : ['fields', 'colunas', 'x'])]: um([(x) => x.join(','), (x) => x])(pedidoFora ?? cols.map(([x]) => x)) } }] : ['mge_crud_find', args];
  // valor comum igual ao nome de um campo protegido não pode passar por cabeçalho
  const isca = nu && js && talvez(.3); if (isca) t = t.replaceAll('"70"', um(['"INTERNO"', '"FTPSENHA"', '"SENHA"'])).replaceAll('"71"', um(['"ATIVO"', '"71"', '"INTERNO"']));
  if (distintas.size < 20_000) distintas.add(t);
  let r; try { r = await c(tool, a, t, s); } catch (e) { r = `ERRO ${e.message} ficticio`; }
  if (r.includes('ficticio')) { const ch = `${k} ${nu ? 'nu' : 'nome'} ${js ? 'json' : 'xml'}`; const v = falhas.get(ch) ?? [0, '']; if (!v[1] || t.length < v[1].length) v[1] = `${t}\n     pedido ${JSON.stringify(a)}\n     -> ${r}`; v[0]++; falhas.set(ch, v); }
  // a mesma resposta sem segredo volta idêntica
  const limpo = (x) => x.replaceAll(k, 'NOMEUSU'); const semSegredo = await c(tool, JSON.parse(limpo(JSON.stringify({ ...a, entityName: undefined, ...(a.payload ? { payload: { ...a.payload, entityName: undefined } } : {}) }))), limpo(t), {});
  if (!isca && semSegredo !== limpo(t)) falhas.set(`MUDOU ${nu ? 'nu' : 'nome'} ${js ? 'json' : 'xml'}`, [1, `${limpo(t)}\n     -> ${semSegredo}`]);
  // quebrado de propósito: não pode dar erro
  const p = Math.floor(R() * t.length); for (const q of [t.slice(0, p), t.slice(p), t.slice(0, p) + um(['<', '>', '"', '</', '<nome><valor/></nome>', '{', ']]>']) + t.slice(p)]) try { await c(tool, a, q, s); } catch (e) { falhas.set(`ERRO ${e.message}`, [1, q]); }
}
assert.equal(falhas.size, 0, [...falhas].map(([k, [q, t]]) => `${k} x${q}: ${t}`.slice(0, 700)).join('\n'));
assert.ok(distintas.size > 5000, `sorteio repetido: ${distintas.size}`);
console.log(`segredos-aleatorio: ok (${n} respostas)`);
