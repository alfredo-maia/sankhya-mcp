// Ligação sem "this." no critério do crud (caso real da Zapi, 17/12/2026): o loadRecords do Sankhya
// só entende this.Ligacao.CAMPO; "Parceiro.TIPPESSOA" vira ORA-00904 "PARCEIRO"."TIPPESSOA".
// O MCP acrescenta o this. antes de enviar e, se ainda assim o Oracle recusar, diz como corrigir.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizarLigacoes, validarResumo, resumir, dicaLigacao } from '../core/crud-paging.js';
import { ligacoesCitadas } from '../core/perm-guard.js';

const n = normalizarLigacoes;

// caso real
const real = "this.DTNEG >= ? AND this.DTNEG <= ? AND this.CODEMP <> 3 AND this.CODTIPOPER IN (55,97) AND Parceiro.TIPPESSOA = 'J'";
assert.equal(n(real), "this.DTNEG >= ? AND this.DTNEG <= ? AND this.CODEMP <> 3 AND this.CODTIPOPER IN (55,97) AND this.Parceiro.TIPPESSOA = 'J'");

// com this já correto: nada muda
assert.equal(n("this.Parceiro.TIPPESSOA = 'J'"), "this.Parceiro.TIPPESSOA = 'J'");
assert.equal(n('THIS.Parceiro.TIPPESSOA = ?'), 'THIS.Parceiro.TIPPESSOA = ?');
// ligação aninhada
assert.equal(n("Parceiro.Cidade.NOMECID = 'GOIANIA'"), "this.Parceiro.Cidade.NOMECID = 'GOIANIA'");
assert.equal(n('(Parceiro.CODCID = ? OR Empresa.CODEMP=1)'), '(this.Parceiro.CODCID = ? OR this.Empresa.CODEMP=1)');
// campo simples, números, funções SQL e nomes todos maiúsculos (alias/tabela) ficam como estão
assert.equal(n('DTNEG >= ? AND VLRNOTA > 1.5'), 'DTNEG >= ? AND VLRNOTA > 1.5');
assert.equal(n("TRUNC(this.DTNEG) = ? AND UPPER(this.Parceiro.NOMEPARC) LIKE 'A%'"), "TRUNC(this.DTNEG) = ? AND UPPER(this.Parceiro.NOMEPARC) LIKE 'A%'");
assert.equal(n('TGFCAB.CODEMP = 1 AND CAB.NUNOTA = ?'), 'TGFCAB.CODEMP = 1 AND CAB.NUNOTA = ?');
// literal entre aspas (inclusive com '' escapado) não é tocado
assert.equal(n("this.OBSERVACAO = 'Parceiro.NOMEPARC' AND Parceiro.ATIVO = 'S'"), "this.OBSERVACAO = 'Parceiro.NOMEPARC' AND this.Parceiro.ATIVO = 'S'");
assert.equal(n("this.OBS = 'd''Agua Parceiro.X' AND Parceiro.ATIVO='S'"), "this.OBS = 'd''Agua Parceiro.X' AND this.Parceiro.ATIVO='S'");
// identificador entre aspas duplas e subconsulta SQL também não
assert.equal(n('"Parceiro"."X" = 1'), '"Parceiro"."X" = 1');
assert.equal(n('this.CODPARC IN (SELECT Par.CODPARC FROM TGFPAR Par WHERE Par.ATIVO = ?) AND Parceiro.ATIVO = ?'),
    'this.CODPARC IN (SELECT Par.CODPARC FROM TGFPAR Par WHERE Par.ATIVO = ?) AND this.Parceiro.ATIVO = ?');
// chamada qualificada (pacote.função) não é ligação
assert.equal(n('Pkg.Funcao(this.NUNOTA) = 1'), 'Pkg.Funcao(this.NUNOTA) = 1');
// vazio e não texto
assert.equal(n(''), '');
assert.equal(n(undefined), '');

// a trava de permissões continua vendo a ligação Parceiro no texto normalizado
assert.deepEqual(ligacoesCitadas({ criteriaExpression: real }), ['Parceiro']);
assert.deepEqual(ligacoesCitadas({ criteriaExpression: n(real) }), ['Parceiro']);

// mge_crud_resumir: o filtro é normalizado na validação e é o que vai para o loadRecords
const a = validarResumo({ rootEntity: 'CabecalhoNota', criteriaExpression: real, somar: ['VLRNOTA'] });
assert.equal(a.erro, undefined);
assert.match(a.criteriaExpression, /AND this\.Parceiro\.TIPPESSOA = 'J'$/);
const enviados = [];
await resumir(a, {
    chave: async () => ({ campos: ['NUNOTA'], numerica: true }),
    pausa: async () => {},
    loadRecords: async (xml) => { enviados.push(xml); return '<serviceResponse status="1"><responseBody><entities total="0"><metadata><fields><field name="NUNOTA"/><field name="VLRNOTA"/></fields></metadata></entities></responseBody></serviceResponse>'; },
});
assert.match(enviados[0], /AND this\.Parceiro\.TIPPESSOA = &apos;J&apos;\)<\/expression>/);
assert.doesNotMatch(enviados[0], / AND Parceiro\.TIPPESSOA/);

// se o Oracle ainda recusar com "LIGACAO"."CAMPO", o erro diz exatamente como escrever
const ora = 'ORA-00904: "PARCEIRO"."TIPPESSOA": identificador inválido';
assert.match(dicaLigacao(ora), /use this\.Ligacao\.CAMPO/);
assert.match(dicaLigacao(ora), /this\.Parceiro\.TIPPESSOA/);
assert.equal(dicaLigacao('ORA-00904: "TIPPESSOA": identificador inválido'), null, 'campo simples inexistente não é erro de ligação');
assert.equal(dicaLigacao('outro erro'), null);
await assert.rejects(resumir(validarResumo({ rootEntity: 'CabecalhoNota', criteriaExpression: 'PARCEIRO.TIPPESSOA = ?' }), {
    chave: async () => ({ campos: ['NUNOTA'], numerica: true }),
    loadRecords: async () => `<serviceResponse status="0"><statusMessage><![CDATA[${ora}]]></statusMessage></serviceResponse>`,
}), /ORA-00904.*use this\.Ligacao\.CAMPO/s);

// mge_crud_load_records (handler): o XML enviado já leva this.Parceiro e a recusa vira erro com a dica
const dir = mkdtempSync(path.join(tmpdir(), 'crud-ligacao-this-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });
const { default: axios } = await import('axios');
const { setCachedSession } = await import('../core/session.js');
const { default: ferramentas } = await import('../tools/dbexplorer-crud.js');
const load = ferramentas.find((t) => t.definition.name === 'mge_crud_load_records');
assert.match(load.definition.inputSchema.properties.criteriaExpression.description, /this\.Ligacao\.CAMPO/);
const { default: resumoTools } = await import('../tools/crud-resumo.js');
assert.match(resumoTools[0].definition.inputSchema.properties.criteriaExpression.description, /this\.Ligacao\.CAMPO/);
setCachedSession({ jsessionid: 'sessao-teste', obtainedAt: Date.now() });
const corpos = [];
let resposta = '<serviceResponse status="1"><responseBody><entities total="0"></entities></responseBody></serviceResponse>';
axios.post = async (url, body) => { assert.match(url, /CRUDServiceProvider\.loadRecords/); corpos.push(String(body)); return { status: 200, data: resposta }; };
let r = await load.handler({ rootEntity: 'CabecalhoNota', fieldset: 'NUNOTA', criteriaExpression: real });
assert.ok(!r.isError, r.content?.[0]?.text);
assert.match(corpos[0], /AND this\.Parceiro\.TIPPESSOA = &apos;J&apos;<\/expression>/);
resposta = `<serviceResponse status="0"><statusMessage><![CDATA[${ora}]]></statusMessage></serviceResponse>`;
r = await load.handler({ rootEntity: 'CabecalhoNota', criteriaExpression: 'PARCEIRO.TIPPESSOA = ?' });
assert.equal(r.isError, true);
assert.match(r.content[0].text, /use this\.Ligacao\.CAMPO/);

console.log('crud-ligacao-this: ok');
