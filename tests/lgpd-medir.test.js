// Medição de dados pessoais (#187): conta por categoria e nunca devolve valor. Dados fictícios.
import assert from 'node:assert/strict';
import { MASK, medirTexto, medidaPara } from '../core/lgpd-mask.js';
import { guiaIndex, GUIAS, SERVER_INSTRUCTIONS } from '../core/guias.js';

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
// resultado enorme: conta o começo, avisa e não trava
const t = Date.now();
const g = medirTexto('<e>' + '<EMAIL>a@b.com</EMAIL>'.repeat(150_000) + '</e>');
assert.ok(g.parcial === true && g.comuns.EMAIL > 80_000 && Date.now() - t < 3000, `${Date.now() - t} ms`);
// os agentes recebem a regra
assert.match(GUIAS['dados-pessoais'] ?? '', /art\. 5º, II/); assert.match(JSON.stringify(guiaIndex()), /dados-pessoais/);
assert.match(SERVER_INSTRUCTIONS, /tema="dados-pessoais"/);
console.log('lgpd-medir: ok');
