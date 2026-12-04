// Testa o bloqueio de tabelas sensíveis por credencial (core/table-guard.js) e o
// repasse de blockedTables do resolve do portal para o agentAccess.
import assert from 'node:assert/strict';
import { compileBlocked, blockedTableIn, checkBlocked, entityTableLookup } from '../core/table-guard.js';

const blocked = compileBlocked(['TSIUSU', 'tfp*', 'TSICTA', 'TSIPAR']);

// sem lista = sem restrição
assert.equal(compileBlocked(null), null);
assert.equal(compileBlocked([]), null);
assert.equal(await checkBlocked('mge_dbexplorer_query', { sql: 'SELECT * FROM TSIUSU' }, null), null);

// SQL: nome exato, prefixo, minúsculas, aspas, subconsulta, comentário
for (const sql of [
    'SELECT NOMEUSU FROM TSIUSU',
    'select * from tsiusu u',
    'SELECT * FROM "TSIUSU"',
    'SELECT CODPROD FROM TGFPRO WHERE CODUSU IN (SELECT CODUSU FROM sankhya.TSIUSU)',
    'SELECT SALARIO FROM TFPFUN',
    'SELECT * FROM TGFPRO /* TSIPAR */',
    'SELECT * FROM TSICTA',
]) {
    const r = await checkBlocked('mge_dbexplorer_query', { sql }, blocked);
    assert.match(r ?? '', /tabela protegida/, sql);
}
// consultas normais passam (inclusive nomes parecidos que não são a tabela)
for (const sql of [
    'SELECT CODPROD, DESCRPROD FROM TGFPRO',
    'SELECT ESTOQUE FROM TGFEST WHERE CODEMP = 1',
    'SELECT CODUSUINC FROM TGFCAB',          // coluna com "USU" não é a tabela
    'SELECT * FROM TSIUSUX',                 // outra tabela
]) {
    assert.equal(await checkBlocked('mge_dbexplorer_query', { sql }, blocked), null, sql);
}
// texto em qualquer argumento (expressão de critério do loadRecords)
assert.equal(blockedTableIn({ criteriaExpression: 'this.CODUSU IN (SELECT CODUSU FROM TSIUSU)' }, blocked), 'TSIUSU');

// crud: entidade resolvida para tabela (TDDINS)
const map = { Produto: 'TGFPRO', Usuario: 'TSIUSU', Funcionario: 'TFPFUN' };
const tableOfEntity = async (e) => map[e] ?? null;
assert.equal(await checkBlocked('mge_crud_find', { entityName: 'Produto', fields: ['CODPROD'] }, blocked, { tableOfEntity }), null);
assert.match(await checkBlocked('mge_crud_find', { entityName: 'Usuario', fields: ['NOMEUSU'] }, blocked, { tableOfEntity }), /Usuario \(TSIUSU\)/);
assert.match(await checkBlocked('mge_crud_load_records', { rootEntity: 'Funcionario', criteriaExpression: '1=1' }, blocked, { tableOfEntity }), /TFPFUN/);
// entidade desconhecida ou com caracteres estranhos: recusa (fecha na dúvida)
assert.match(await checkBlocked('mge_crud_find', { entityName: 'Inexistente', fields: [] }, blocked, { tableOfEntity }), /não foi possível confirmar/);
assert.match(await checkBlocked('mge_crud_find', { entityName: "Produto' OR '1'='1", fields: [] }, blocked, { tableOfEntity }), /tabela protegida/);
// outras ferramentas de leitura seguem
assert.equal(await checkBlocked('mge_consulta_produtos', { termo: 'parafuso' }, blocked), null);

// busca entidade → tabela pelo dbexplorer do cliente, com cache e nome higienizado
let calls = 0; let lastSql = '';
const lookup = entityTableLookup(async (sql) => {
    calls++; lastSql = sql;
    return { content: [{ type: 'text', text: JSON.stringify({ responseBody: { rows: [['TSIUSU']] } }, null, 2) }] };
});
assert.equal(await lookup('Usuario'), 'TSIUSU');
assert.equal(await lookup('Usuario'), 'TSIUSU');
assert.equal(calls, 1);
assert.match(lastSql, /NOMEINSTANCIA = 'Usuario'/);
const empty = entityTableLookup(async () => ({ content: [{ type: 'text', text: '{"responseBody":{"rows":[]}}' }] }));
assert.equal(await empty('Nada'), null);

console.log('table-guard: ok');
