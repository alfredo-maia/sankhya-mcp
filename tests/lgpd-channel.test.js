// Canal WhatsApp: máscara LGPD (core/lgpd-mask.js) e travas do gateway (core/channel-guard.js).
// Cada caso de máscara tem um controle positivo (o dado comum continua visível), para o
// teste não passar mascarando tudo.
import assert from 'node:assert/strict';
import { MASK, isPersonalField, maskPatterns, maskText, maskResult } from '../core/lgpd-mask.js';
import { compileAllowed, checkChannel } from '../core/channel-guard.js';
import { entityTableLookup } from '../core/table-guard.js';
import { criarResumo, lerCampo } from '../core/crud-paging.js';

// nomes de campo
for (const f of ['CGC_CPF', 'Parceiro_CGC_CPF', 'EMAIL', 'EMAILNFE', 'TELEFONE', 'FAX', 'CEP', 'NUMEND', 'DTNASC', 'IDENTINSCESTAD', 'AD_CPFRESP', 'Contato_CELULAR', 'RG', 'SALARIOBASE']) {
    assert.ok(isPersonalField(f), f);
}
for (const f of ['CODPARC', 'NOMEPARC', 'VLRNOTA', 'CODCID', 'Cidade_NOMECID', 'DTNEG', 'CODEMP', 'CODEND', 'CGC', 'RAZAOSOCIAL', 'PRECO', 'CEPAGEM']) {
    assert.ok(!isPersonalField(f), f);
}

// padrões no texto livre
assert.equal(maskPatterns('mande para ana@empresa.com.br'), `mande para ${MASK}`);
assert.equal(maskPatterns('CPF 529.982.247-25 ok'), `CPF ${MASK} ok`);
assert.equal(maskPatterns('CNPJ 11.222.333/0001-81'), 'CNPJ 11.222.333/0001-81', 'CNPJ é de empresa: aparece (SPEC 221)');
assert.equal(maskPatterns('fone (62) 99123-0496'), `fone ${MASK}`);
assert.equal(maskPatterns('cpf 52998224725 cnpj 11222333000181'), `cpf ${MASK} cnpj 11222333000181`);
// número de 11/14 dígitos que NÃO é CPF/CNPJ válido continua (ex.: código, chave)
assert.equal(maskPatterns('pedido 12345678901 nota 12345678901234'), 'pedido 12345678901 nota 12345678901234');
assert.equal(maskPatterns('valor 1.234,56 em 05/12/2026 NUNOTA 998877'), 'valor 1.234,56 em 05/12/2026 NUNOTA 998877');

// XML com elemento por campo (inclusive campo de ligação e CDATA), vazio continua vazio
const xml = '<entity><NOMEPARC>JOAO</NOMEPARC><CGC_CPF>12345</CGC_CPF><Parceiro_EMAIL><![CDATA[x@y.com]]></Parceiro_EMAIL><TELEFONE/><FAX></FAX><VLRNOTA>10</VLRNOTA></entity>';
const mx = maskText(xml);
assert.match(mx, /<NOMEPARC>JOAO<\/NOMEPARC>/);
assert.match(mx, /<VLRNOTA>10<\/VLRNOTA>/);
assert.match(mx, new RegExp(`<CGC_CPF>\\${MASK.slice(0, 1)}`));
assert.ok(!mx.includes('12345') && !mx.includes('x@y.com'));
assert.match(mx, /<TELEFONE\/>/); assert.match(mx, /<FAX><\/FAX>/);

// XML posicional (metadata + f0..fN)
const pos = '<metadata><fields><field name="CODPARC"/><field name="CGC_CPF"/><field name="NOMEPARC"/></fields></metadata><entity><f0>7</f0><f1>98765</f1><f2>MARIA</f2></entity><entity><f0>8</f0><f1>55555</f1><f2>ANA</f2></entity>';
const mp = maskText(pos);
assert.match(mp, /<f0>7<\/f0>/); assert.match(mp, /<f2>MARIA<\/f2>/); assert.match(mp, /<f2>ANA<\/f2>/);
assert.ok(!mp.includes('98765') && !mp.includes('55555'));

// atributo com nome de campo
assert.ok(!maskText('<row CODPARC="1" EMAIL="a@b.co" NOMEPARC="X"/>').includes('a@b.co'));
assert.match(maskText('<row CODPARC="1" EMAIL="a@b.co" NOMEPARC="X"/>'), /NOMEPARC="X"/);

// JSON: chaves, {"$": valor} do Sankhya e fieldsMetadata + rows
const js = JSON.parse(maskText(JSON.stringify({ responseBody: {
    entity: { CGC_CPF: { $: '52998224725' }, NOMEPARC: { $: 'JOSE' } },
    fieldsMetadata: [{ name: 'CODPARC' }, { name: 'TELEFONE' }], rows: [[1, '62991230496'], [2, null]],
} })));
assert.equal(js.responseBody.entity.CGC_CPF.$, MASK);
assert.equal(js.responseBody.entity.NOMEPARC.$, 'JOSE');
assert.deepEqual(js.responseBody.rows, [[1, MASK], [2, null]]);

// resumo (mge_crud_resumir): a chave vem como foi pedida, com ligação e período
const pedidos = ['Parceiro.TELEFONE', 'Parceiro.CEP', 'Parceiro.Contato.CELULAR', 'DTNASC:ano', 'Parceiro.NOMEPARC', 'Parceiro.Cidade.NOMECID', 'DTNEG:mes'].map(lerCampo);
const resumo = criarResumo(pedidos, [lerCampo('VLRNOTA')]);
resumo.add([{ Parceiro_TELEFONE: '1132654321', Parceiro_CEP: '13083970', Parceiro_Contato_CELULAR: '11987650000', DTNASC: '05/03/1987', Parceiro_NOMEPARC: 'LOJA A', Parceiro_Cidade_NOMECID: 'CAMPINAS', DTNEG: '10/12/2026', VLRNOTA: '150' }]);
const claro = JSON.stringify(resumo.resultado('VLRNOTA', 30));
for (const v of ['1132654321', '13083970', '11987650000', '1987']) assert.ok(claro.includes(v), `o caso precisa conter ${v}`);
const g = JSON.parse(maskText(claro)).grupos[0];
for (const k of ['Parceiro.TELEFONE', 'Parceiro.CEP', 'Parceiro.Contato.CELULAR', 'DTNASC:ano']) assert.equal(g.grupo[k], MASK, k);
assert.equal(g.grupo['Parceiro.NOMEPARC'], 'LOJA A'); assert.equal(g.grupo['Parceiro.Cidade.NOMECID'], 'CAMPINAS');
assert.match(g.grupo['DTNEG:mes'], /12\/2026/); assert.equal(g.soma.VLRNOTA, 150); assert.equal(g.contagem, 1);
for (const f of ['Parceiro.CODCID', 'Produto.PRECO', 'DTNEG:ano', 'a.b', '']) assert.ok(!isPersonalField(f), f);

// resultado MCP: só texto sai; cópia estruturada (sem máscara) é descartada
const r = maskResult({ content: [{ type: 'text', text: '<EMAIL>a@b.co</EMAIL>' }, { type: 'resource', resource: { text: 'a@b.co' } }], structuredContent: { EMAIL: 'a@b.co' } });
assert.equal(r.content.length, 1); assert.equal(r.structuredContent, undefined);
assert.ok(!JSON.stringify(r).includes('a@b.co'));

// ─── travas do canal ───
const allowed = compileAllowed(['mge_crud_find', 'mge_crud_load_records', 'mge_guia']);
assert.equal(compileAllowed(null), null);
assert.equal(checkChannel('mge_dbexplorer_query', { sql: 'select 1' }, null), null, 'sem lista: regras normais');
assert.match(checkChannel('mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }, allowed), /não está disponível pelo WhatsApp/);
assert.match(checkChannel('memory_query', {}, allowed), /não está disponível/);
assert.equal(checkChannel('mge_crud_find', { entityName: 'Parceiro', fields: ['NOMEPARC', 'CGC_CPF'], criterioFields: { CODPARC: 10 } }, allowed), null, 'pedir campo pessoal pode (sai mascarado)');
assert.equal(checkChannel('mge_crud_load_records', { rootEntity: 'Parceiro', fieldset: 'CODPARC,EMAIL', criteriaExpression: 'this.CODPARC = ? AND this.DTCAD >= ?', parameters: [{ type: 'I', value: 1 }] }, allowed), null);
for (const filtro of ['CODPARC IN (SELECT 1 FROM DUAL)', 'x=1 union all select 1', '1=1 --', '1=1 /* */', 'A=1; DROP TABLE X', "DBMS_PIPE.RECEIVE_MESSAGE('a',10)=1", 'EXISTS(sElEcT 1)']) {
    assert.match(checkChannel('mge_crud_find', { entityName: 'Parceiro', fields: ['NOMEPARC'], filtroPersonalizado: filtro }, allowed) || '', /subconsulta|comando SQL|comentário/, filtro);
}
assert.match(checkChannel('mge_crud_load_records', { rootEntity: 'Parceiro', criteriaExpression: 'this.CGC_CPF LIKE ?', parameters: [{ type: 'S', value: '529%' }] }, allowed), /dado pessoal \(CGC_CPF\)/);
assert.match(checkChannel('mge_crud_find', { entityName: 'Parceiro', fields: ['NOMEPARC'], criterioFields: { EMAIL: 'a@b.co' } }, allowed), /dado pessoal \(EMAIL\)/);
assert.match(checkChannel('mge_crud_load_records', { rootEntity: 'Nota', criteriaExpression: 'this.Parceiro.TELEFONE = ?' }, allowed), /dado pessoal \(TELEFONE\)/);
// "select" escondido no nome da entidade também é recusado
assert.match(checkChannel('mge_crud_find', { entityName: 'X WHERE 1=(SELECT 1)', fields: ['A'] }, allowed), /subconsulta/);

// busca entidade → tabela: nome com aspas não chega ao SQL interno
const sent = [];
const lookup = entityTableLookup(async (sql) => { sent.push(sql); return { content: [{ type: 'text', text: '{"rows":[["TGFPAR"]]}' }] }; });
assert.equal(await lookup('Parceiro'), 'TGFPAR');
for (const bad of ["Parceiro' OR '1'='1", 'Parceiro--', 'A B', '', "x'||(select 1 from dual)||'"]) assert.equal(await lookup(bad), null, bad);
assert.equal(sent.length, 1, 'só a consulta legítima foi feita');
console.log('lgpd-channel: ok');
