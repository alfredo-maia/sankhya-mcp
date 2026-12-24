// Tabelas lidas por um SELECT (core/sql-tables.js), usadas pela trava do SQL livre. Casos que
// tentam esconder uma tabela (comentário, aspas, subconsulta, CTE, lista com vírgula, UNION) e
// controles positivos (texto entre aspas e funções com FROM não viram tabela).
import assert from 'node:assert/strict';
import { tabelasDoSql as t } from '../core/sql-tables.js';

const tab = (sql) => t(sql).tabelas;
assert.deepEqual(tab('SELECT * FROM TGFCAB'), ['TGFCAB']);
assert.deepEqual(tab('select c.nunota from tgfcab c inner join tgfpar p on p.codparc = c.codparc'), ['TGFCAB', 'TGFPAR']);
assert.deepEqual(tab('SELECT * FROM TGFCAB C, TGFPAR P, TGFTOP WHERE 1=1'), ['TGFCAB', 'TGFPAR', 'TGFTOP']);
assert.deepEqual(tab('SELECT * FROM (SELECT * FROM TGFFIN) X, TSIUSU U'), ['TGFFIN', 'TSIUSU'], 'lista continua depois da subconsulta');
assert.deepEqual(tab('SELECT * FROM TGFCAB WHERE CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE EXISTS (SELECT 1 FROM TSIUSU))'), ['TGFCAB', 'TGFPAR', 'TSIUSU']);
assert.deepEqual(tab('SELECT (SELECT MAX(INTERNO) FROM TSIUSU) FROM DUAL'), ['TSIUSU'], 'subconsulta escalar no SELECT');
assert.deepEqual(tab('WITH X AS (SELECT * FROM TGFFIN), Y AS (SELECT * FROM X) SELECT * FROM Y JOIN TGFPAR P ON 1 = 1'), ['TGFFIN', 'TGFPAR'], 'CTE não é tabela, o que ela lê é');
assert.deepEqual(tab('SELECT * FROM TGFCAB UNION ALL SELECT * FROM TGFFIN MINUS SELECT * FROM TFPFUN'), ['TFPFUN', 'TGFCAB', 'TGFFIN']);
assert.deepEqual(tab('SELECT * FROM SANKHYA.TSIUSU'), ['TSIUSU'], 'esquema');
assert.deepEqual(tab('SELECT * FROM "TSIUSU"'), ['TSIUSU'], 'aspas duplas');
assert.deepEqual(tab('SELECT * FROM [dbo].[TSIUSU]'), ['TSIUSU'], 'colchetes (SQL Server)');
assert.deepEqual(tab('SELECT * FROM tsiusu u'), ['TSIUSU'], 'minúsculas');
assert.deepEqual(tab('SELECT * FROM/**/TSIUSU'), ['TSIUSU'], 'comentário colado');
assert.deepEqual(tab('SELECT * FROM TGFCAB -- FROM TSIUSU\n'), ['TGFCAB'], 'comentário de linha não é tabela');
assert.deepEqual(tab("SELECT * FROM TGFCAB WHERE OBS = 'x FROM TSIUSU' AND Y = 'a''b FROM TFPFUN'"), ['TGFCAB'], 'texto entre aspas não é tabela');
assert.deepEqual(tab('SELECT EXTRACT(YEAR FROM DTNEG), TRIM(BOTH \' \' FROM NOMEPARC) FROM TGFCAB'), ['TGFCAB'], 'FROM de função');
assert.deepEqual(tab('SELECT 1 FROM DUAL'), []);
assert.deepEqual(tab('SELECT CAST(1 AS NUMBER(10)) FROM TGFPRO'), ['TGFPRO']);
assert.deepEqual(tab('SELECT * FROM TGFCAB C LEFT OUTER JOIN TGFTOP T ON T.CODTIPOPER = C.CODTIPOPER RIGHT JOIN TGFVEN V ON 1=1 FULL OUTER JOIN TGFEMP E ON 1=1'), ['TGFCAB', 'TGFEMP', 'TGFTOP', 'TGFVEN']);
assert.deepEqual(tab('SELECT * FROM TGFCAB AS C JOIN TGFPAR AS P ON 1=1'), ['TGFCAB', 'TGFPAR']);
// o que não dá para conferir vira dúvida (quem chama recusa)
for (const sql of ['SELECT * FROM TABLE(PKG.F())', 'SELECT * FROM TGFCAB C CROSS APPLY F(C.NUNOTA)', 'SELECT * FROM PKG.F(1)',
    'SELECT * FROM XMLTABLE(\'/a\' PASSING X)', 'SELECT * FROM OPENQUERY(L, \'select 1\')', 'SELECT * FROM LATERAL (SELECT 1 FROM DUAL)', 'SELECT * FROM', 'SELECT * FROM (SELECT 1 FROM TGFCAB']) {
    assert.ok(t(sql).duvida, sql);
}
assert.equal(t('SELECT * FROM TGFCAB C JOIN TGFPAR P ON 1=1').duvida, null);
// literal com "--" ou "/*" não é comentário (o Oracle lê o literal inteiro): a tabela depois dele conta
assert.deepEqual(tab("SELECT * FROM TGFCAB WHERE OBS <> '--' AND CODPARC IN (SELECT CODPARC FROM TGFPAR)"), ['TGFCAB', 'TGFPAR']);
assert.deepEqual(tab("SELECT * FROM TGFCAB WHERE OBS <> '/*' AND CODPARC IN (SELECT CODPARC FROM TGFPAR) AND OBS <> '*/'"), ['TGFCAB', 'TGFPAR']);
assert.deepEqual(tab("SELECT * FROM TGFCAB WHERE OBS <> 'a''--' AND CODPARC IN (SELECT CODPARC FROM TGFPAR)"), ['TGFCAB', 'TGFPAR'], 'aspas escapadas');
assert.deepEqual(tab('SELECT "A--B", "C/*" FROM TGFCAB, TGFPAR'), ['TGFCAB', 'TGFPAR'], '-- e /* entre aspas duplas');
assert.deepEqual(tab("SELECT * FROM TGFCAB /* 'x */ , TGFPAR -- 'y\n"), ['TGFCAB', 'TGFPAR'], 'aspas dentro de comentário');
assert.equal(t("SELECT * FROM TGFCAB WHERE OBS = N'x'").duvida, null, "N'...' é literal comum");
assert.equal(t("SELECT * FROM TGFCAB WHERE Q = 'x'").duvida, null, 'coluna Q não é aspas alternativas');
// aspas alternativas (q'[...]'), literal ou comentário sem fechar: dúvida
for (const sql of ["SELECT * FROM TGFCAB WHERE OBS <> q'[ ' ]' AND CODPARC IN (SELECT CODPARC FROM TGFPAR)", "SELECT * FROM TGFCAB WHERE OBS = Q'{x}'",
    "SELECT * FROM TGFCAB WHERE OBS = nq'!x!'", "SELECT * FROM TGFCAB WHERE OBS = 'x", 'SELECT * FROM TGFCAB /* x', 'SELECT "X FROM TGFCAB']) {
    assert.ok(t(sql).duvida, sql);
}
// Formas de citar a tabela que o leitor antigo não via (#161)
for (const q of [
    'SELECT * FROM TGFCAB C JOIN TGFPAR P ON P.CODPARC = C.CODPARC, TGFFIN F',
    'SELECT * FROM (TGFFIN F INNER JOIN TGFPAR P ON P.CODPARC = F.CODPARC)',
    'WITH TGFFIN AS (SELECT * FROM SANKHYA.TGFFIN) SELECT * FROM TGFFIN',
    'WITH TGFFIN AS (SELECT * FROM TGFFIN) SELECT * FROM TGFFIN',
    'SELECT * FROM TGFFIN, (WITH TGFFIN AS (SELECT 1 X FROM DUAL) SELECT * FROM TGFFIN) Z',
    'SELECT * FROM TGFCAB C (NOLOCK), TGFFIN F',
    'SELECT 1 FROM TGFPAR P JOIN TGFCAB C ON C.CODPARC = (SELECT MAX(CODPARC) FROM TGFFIN)',
]) assert.ok(t(q).tabelas.includes('TGFFIN') && !t(q).duvida, q);
for (const [q, e] of [["SELECT NOMEPARC FROM TGFPAR FOR XML PATH(''), TYPE", 'TGFPAR'], ['SELECT NOMEPARC FROM TGFPAR FOR XML AUTO, ELEMENTS', 'TGFPAR'], ["SELECT NOMEPARC FROM TGFPAR FOR JSON PATH, ROOT('a')", 'TGFPAR']]) assert.deepEqual(t(q), { tabelas: [e], duvida: null }, q);
for (const q of ['SELECT 1 FROM"TGFFIN"', 'SELECT 1 FROM[TGFFIN]', 'SELECT 1 FROM DUAL "WHERE", TGFFIN', 'SELECT 1 FROM DUAL D JOIN (SELECT 1 X FROM DUAL) S ON START = 1, TGFFIN', 'SELECT 1 FROM SANKHYA . TGFFIN', 'SELECT 1 FROM DUAL WINDOW W AS (ORDER BY 1), TGFFIN AS (ORDER BY 1) UNION ALL SELECT 1 FROM TGFFIN']) assert.deepEqual(t(q).tabelas, ['TGFFIN'], q);
assert.deepEqual(t('WITH R (N) AS (SELECT 1 FROM TGFCAB UNION ALL SELECT N + 1 FROM R) SELECT * FROM R').tabelas, ['TGFCAB']);

console.log('sql-tables: ok');
