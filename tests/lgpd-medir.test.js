// Medição de dados pessoais (#187): conta por categoria e nunca devolve valor. Dados fictícios.
import assert from 'node:assert/strict';
import { MASK, medirTexto } from '../core/lgpd-mask.js';
import { medidaPara } from '../core/lgpd-registro.js';
import { guiaIndex, GUIAS, SERVER_INSTRUCTIONS } from '../core/guias.js';
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }; // ms de processador: máquina ocupada não conta

const json = (cols, rows) => JSON.stringify({ fieldsMetadata: cols.map((name) => ({ name })), rows });
// posicional: conta por campo; vazio, nulo e mascarado ficam fora
assert.deepEqual(medirTexto(json(['CODPARC', 'NOMEPARC', 'CGC_CPF', 'EMAIL', 'VLRNOTA'],
    [[1, 'ANA LIMA', '52998224725', 'ana@exemplo.com', 10], [2, 'RUI SA', null, '', 20], [3, 'LIA', MASK, ' ', 30]])),
{ comuns: { NOME: 3, CPF_CNPJ: 1, EMAIL: 1 }, sensiveis: {} });
// sensíveis (art. 5º, II) separados dos comuns
assert.deepEqual(medirTexto(json(['CODFUNC', 'NOMEFUNC', 'CODCID10', 'CODSIND', 'RACACOR', 'SALARIOBASE'], [[1, 'ANA', 'F32', 4, 2, 3000]])),
    { comuns: { NOME: 1, SALARIO: 1 }, sensiveis: { SAUDE: 1, SINDICATO: 1, RACA_ETNIA: 1 } });
// controle: campo comum do ERP não é dado pessoal (CODCID é cidade)
assert.deepEqual(medirTexto(json(['NUNOTA', 'CODCID', 'NOMECID', 'CODEMP', 'DTNEG', 'CHAVENFE'],
    [[20261200457, 5, 'CAMPINAS', 1, '01/12/2026', '35261211222333000181550010000012341000012349']])), { comuns: {}, sensiveis: {} });
// XML por nome, posicional e CDATA
assert.deepEqual(medirTexto('<e><NOMEPARC>ANA</NOMEPARC><Parceiro_CGC_CPF><![CDATA[52998224725]]></Parceiro_CGC_CPF><TELEFONE/><FAX></FAX><VLR>9</VLR></e>'),
    { comuns: { NOME: 1, CPF_CNPJ: 1 }, sensiveis: {} });
assert.deepEqual(medirTexto('<fields><field name="CODPARC"/><field name="EMAIL"/></fields><e><f0>7</f0><f1>a@b.com</f1></e><e><f0>8</f0><f1></f1></e>'),
    { comuns: { EMAIL: 1 }, sensiveis: {} });
// texto livre e apelido no SQL: pelo formato
assert.deepEqual(medirTexto(json(['X', 'OBS'], [['529.982.247-25', 'ligar (11) 98765-4321 ou ana@exemplo.com']])),
    { comuns: { CPF_CNPJ: 1, TELEFONE: 1, EMAIL: 1 }, sensiveis: {} });
// nada do conteúdo vaza na medida, e só mede quando ligado
const r = { content: [{ type: 'text', text: json(['NOMEPARC', 'CGC_CPF'], [['ANA LIMA', '52998224725']]) }] };
const on = { security: { dadosPessoais: 'observar' } };
assert.deepEqual(medidaPara(on, r), { dadosPessoais: { comuns: { NOME: 1, CPF_CNPJ: 1 }, sensiveis: {} } });
assert.doesNotMatch(JSON.stringify(medidaPara(on, r)), /ANA|529|NOMEPARC/);
for (const f of [null, undefined, {}, { security: {} }]) assert.deepEqual(medidaPara(f, r), {});
assert.deepEqual(medidaPara(on, null), {});
// formatos das ferramentas: ligação com ponto (resumir), JSON posicional do serviço genérico, segunda via e relatório
assert.deepEqual(medirTexto(JSON.stringify({ grupos: [
    { grupo: { 'Parceiro.NOMEPARC': 'ANA', 'Parceiro.EMAIL': 'x', 'Produto.DESCRPROD': 'CIMENTO' }, registros: 3 },
    { grupo: { 'Funcionario.CODSIND': 4, 'Funcionario.RACACOR': 2, 'Funcionario.CODCID10': 'F32' }, registros: 1 }] })),
{ comuns: { NOME: 1, EMAIL: 1 }, sensiveis: { SINDICATO: 1, RACA_ETNIA: 1, SAUDE: 1 } });
const campos = { fields: { field: [{ name: 'CODPARC' }, { name: 'Parceiro.NOMEPARC' }, { name: 'CGC_CPF' }] } };
for (const entity of [{ f0: { $: '1' }, f1: { $: 'ANA' }, f2: { $: '52998224725' } }, [{ f0: { $: '1' }, f1: { $: 'ANA' }, f2: { $: '52998224725' } }, { f0: { $: '2' }, f1: {}, f2: { $: '' } }]]) {
    assert.deepEqual(medirTexto(JSON.stringify({ entities: { total: '2', metadata: campos, entity } })), { comuns: { NOME: 1, CPF_CNPJ: 1 }, sensiveis: {} });
}
assert.deepEqual(medirTexto(JSON.stringify({ titulos: [{ nuFin: 1, parceiro: 'ANA', valor: 10 }, { nuFin: 2, parceiro: null }] })), { comuns: { NOME: 1 }, sensiveis: {} });
const rel = { content: [{ type: 'text', text: JSON.stringify({ titulo: 'Top', ranking: [{ nome: 'ANA', valor: 9 }, { nome: 'RUI', valor: 5 }] }) }] };
assert.deepEqual(medidaPara(on, rel, { agruparPor: ['CODPARC', 'Parceiro.NOMEPARC'] }).dadosPessoais.comuns, { NOME: 2 });
assert.deepEqual(medidaPara(on, rel, { agruparPor: ['CODPROD', 'Produto.DESCRPROD'] }).dadosPessoais.comuns, {}, 'ranking de produto não é dado pessoal');
// texto longo sem quebra (binário em hexadecimal, tags sem fim): custo proporcional ao tamanho
for (const [nome, longo] of Object.entries({ hex: 'A1'.repeat(500_000), arrobas: 'a@'.repeat(300_000), pontos: 'a.'.repeat(300_000), tags: '<a '.repeat(200_000), cdata: '<a><![CDATA['.repeat(60_000), campos: '<field '.repeat(100_000), espacos: `a${' '.repeat(500_000)}` })) {
    for (const t of [longo, JSON.stringify({ x: longo })]) { const i = cpu(); medirTexto(t); assert.ok(cpu() - i < 1000, `${nome}: ${Math.round(cpu() - i)} ms`); }
}
// resultado enorme: conta o começo, avisa e não trava
const t = cpu();
const g = medirTexto('<e>' + '<EMAIL>a@b.com</EMAIL>'.repeat(150_000) + '</e>');
assert.ok(g.parcial === true && g.comuns.EMAIL > 80_000 && cpu() - t < 3000, `${Math.round(cpu() - t)} ms`);
// JSON grande (SELECT amplo): os campos continuam contados pelo nome, sem corte
const tabela = (n, extra) => JSON.stringify({ responseBody: { fieldsMetadata: [{ name: 'NOMEFUNC' }, { name: 'CODCID10' }, { name: 'OBS' }], rows: Array.from({ length: n }, () => ['ANA', 'F32', extra]) } });
const amplo = tabela(5000, 'x'.repeat(560)); assert.ok(amplo.length > 2_500_000);
assert.deepEqual(medirTexto(amplo), { comuns: { NOME: 5000 }, sensiveis: { SAUDE: 5000 } });
// acima do teto do JSON não dá para contar pelo campo: sempre avisa
const i2 = cpu(); assert.equal(medirTexto(tabela(5000, 'x'.repeat(1800))).parcial, true); assert.ok(cpu() - i2 < 1000);
// relatório com divisão por cor: a lista `divisao` segue o empilharPor, não o ranking
const dois = { content: [{ type: 'text', text: JSON.stringify({ ranking: [{ nome: 'A', valor: 1 }, { nome: 'B', valor: 2 }, { nome: 'C', valor: 3 }], divisao: [{ nome: 'D', valor: 1 }, { nome: 'E', valor: 2 }] }) }] };
assert.deepEqual(medidaPara(on, dois, { agruparPor: ['Produto.DESCRPROD'], empilharPor: 'Parceiro.NOMEPARC' }).dadosPessoais.comuns, { NOME: 2 });
assert.deepEqual(medidaPara(on, dois, { agruparPor: ['Parceiro.NOMEPARC'], empilharPor: 'Produto.DESCRPROD' }).dadosPessoais.comuns, { NOME: 3 });
// nome de tag absurdo não custa caro
const i3 = cpu(); const tag = 'CPF_'.repeat(50_000); medirTexto(`<${tag}>1</${tag}>`); assert.ok(cpu() - i3 < 1000, `tag: ${Math.round(cpu() - i3)} ms`);
// os agentes recebem a regra
assert.match(GUIAS['dados-pessoais'] ?? '', /art\. 5º, II/); assert.match(JSON.stringify(guiaIndex()), /dados-pessoais/);
assert.match(SERVER_INSTRUCTIONS, /tema="dados-pessoais"/);
console.log('lgpd-medir: ok');
