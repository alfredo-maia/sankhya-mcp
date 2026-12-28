// Valores da folha por funcionário escondidos; total por grupo liberado (core/folha.js). Só dados fictícios.
import assert from 'node:assert/strict';
import { BLOQUEADO, MASK, isPersonalField, isSensitiveField, maskText } from '../core/lgpd-mask.js';
import { comProtecao, recusaDaProtecao } from '../core/protecao-dados.js';

const recusas = new WeakSet();
const recusar = (t) => { const r = { isError: true, content: [{ type: 'text', text: t }] }; recusas.add(r); return r; };
const ctx = { currentFeatures: () => ({ security: { mascararDados: true, bloquearSensiveis: true } }), maskOn: () => false };
const chama = async (name, args, texto) => (await comProtecao(ctx, { params: { name, arguments: args } }, async () => ({ content: [{ type: 'text', text: texto }] }), recusar, recusas)).content[0].text;
const linhas = (nomes, ...rows) => JSON.stringify({ fieldsMetadata: nomes.map((name) => ({ name })), rows });
const sql = async (q, nomes, ...rows) => { const t = await chama('mge_dbexplorer_query', { sql: q }, linhas(nomes, ...rows)); return t.startsWith('RECUSADO') ? t : JSON.parse(t).rows; };
const recusa = (q) => recusaDaProtecao('mge_dbexplorer_query', { sql: q }, { mascarar: true, bloquear: true });

// por funcionário: escondido, com nome próprio da folha ou com nome comum
assert.deepEqual(await sql('SELECT CODFUNC, VLREVENTO FROM TFPFOL', ['CODFUNC', 'VLREVENTO'], [7, 5000.5]), [[7, MASK]]);
assert.deepEqual(await sql('SELECT CODFUNC, VLRMOV FROM TFPMOV', ['CODFUNC', 'VLRMOV'], [7, 5000.5]), [[7, MASK]]);
assert.deepEqual(await sql('SELECT * FROM TFPAUDITAALTSAL', ['CODFUNC', 'SALANT'], [7, 5000.5]), [[7, MASK]]);
assert.deepEqual(JSON.parse(await chama('mge_crud_find', { entityName: 'MovimentoPessoal', fields: ['CODFUNC', 'VLRMOV'] }, '{"CODFUNC":7,"VLRMOV":"5000.5"}')), { CODFUNC: 7, VLRMOV: MASK });
for (const entityName of ['TFPAuditaAlteracaoSalarial', 'RemuneracaoTrabalhador', 'EventosFolha', 'S1200_DMDEV_DRPA', 'Funcionario']) assert.match(await chama('mge_crud_find', { entityName, fields: ['SALANT'] }, '{"SALANT":"5000.5","VALOR":"10.5"}'), /^\{\s*"SALANT": "\[protegido\]",\s*"VALOR": "\[protegido\]"/, entityName);
// os mesmos nomes fora da folha continuam aparecendo
assert.deepEqual(await sql('SELECT CODPARC, VLRMOV, VALOR, SALANT FROM TGFMMS', ['CODPARC', 'VLRMOV', 'VALOR', 'SALANT'], [7, 1.5, 2.5, 3.5]), [[7, 1.5, 2.5, 3.5]]);
assert.deepEqual(await sql('SELECT CODPARC, SUM(VLRNOTA) TOTAL FROM TGFCAB GROUP BY CODPARC', ['CODPARC', 'TOTAL'], [7, 900]), [[7, 900]]);
assert.deepEqual(JSON.parse(await chama('mge_crud_find', { entityName: 'Produto', fields: ['VALOR'], criterioFields: { REFERENCIA: 'S1200' } }, '{"VALOR":"9.5"}')), { VALOR: '9.5' }, 'código de produto não é entidade da folha');

// total por grupo de 5 pessoas ou mais: liberado
const G = 'HAVING COUNT(DISTINCT CODFUNC) >= 5';
for (const q of [`SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODEMP ${G}`, `SELECT CODEMP, SUM(VLREVENTO) AS TOTAL FROM TFPFOL GROUP BY CODEMP ${G} ORDER BY 2 DESC`,
    'SELECT F.CODDEP, SUM(NVL(L.VLREVENTO,0) * L.TIPEVENTO) TOTAL FROM TFPFOL L JOIN TFPFUN F ON F.CODFUNC = L.CODFUNC AND F.CODEMP = L.CODEMP GROUP BY F.CODDEP HAVING COUNT(DISTINCT F.CODFUNC) > 4',
    `SELECT CODEMP, SUM(VLRMOV) TOTAL FROM TFPMOV WHERE REFERENCIA >= '01/01/2026' GROUP BY CODEMP ${G}`, `SELECT CODEMP, SUM(SALBASE) TOTAL, COUNT(DISTINCT CODFUNC) QTD FROM TFPBAS GROUP BY CODEMP ${G}`]) {
    assert.deepEqual(await sql(q, ['GRUPO', 'TOTAL'], [1, 90000.5]), [[1, 90000.5]], q);
}
// tudo o que ainda mostraria o valor de uma pessoa: recusado
for (const q of ['SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODEMP', 'SELECT CODFUNC, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODFUNC']) {
    assert.deepEqual(await sql(q, ['GRUPO', 'TOTAL'], [7, 5000.5]), [[7, MASK]], `apelido TOTAL sem grupo mínimo sai escondido: ${q}`);
}
for (const q of ['SELECT CODEMP, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODEMP', 'SELECT CODFUNC, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODFUNC',
    'SELECT CODEMP, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODEMP HAVING COUNT(DISTINCT CODFUNC) >= 1', 'SELECT CODEMP, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODEMP HAVING COUNT(DISTINCT CODFUNC) >= 5 - 4',
    `SELECT CODEMP, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODEMP ${G} OR 1 = 1`, `SELECT CODEMP, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODEMP HAVING COUNT(CODFUNC) >= 5`,
    `SELECT CODEMP, MAX(VLREVENTO) T FROM TFPFOL GROUP BY CODEMP ${G}`, `SELECT CODEMP, SUM(VLREVENTO) T, MAX(VLRCALCULO) M FROM TFPFOL GROUP BY CODEMP ${G}`,
    `SELECT CODEMP, SUM(CASE WHEN CODFUNC = 7 THEN VLREVENTO END) T FROM TFPFOL GROUP BY CODEMP ${G}`, `SELECT CODEMP, SUM(DECODE(CODFUNC,7,VLREVENTO,0)) T FROM TFPFOL GROUP BY CODEMP ${G}`,
    `SELECT SUM(L.VLREVENTO) T FROM TFPFUN F LEFT JOIN TFPFOL L ON L.CODFUNC = 7 HAVING COUNT(DISTINCT F.CODFUNC) >= 5`,
    `SELECT CODEMP, SUM(VLREVENTO) T FROM TFPFOL WHERE CODFUNC IN (7) GROUP BY CODEMP ${G}`, `SELECT T FROM (SELECT CODFUNC, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODFUNC) X`,
    'SELECT VLRMOV AS X FROM TFPMOV', 'SELECT VLRMOV * 2 X FROM TFPMOV', "SELECT CODEMP, SUM(VLREVENTO) T /* HAVING COUNT(DISTINCT CODFUNC) >= 5 */ FROM TFPFOL GROUP BY CODEMP"]) {
    assert.match(recusa(q) ?? 'passou', /valores da folha por funcionário/, q);
}
assert.equal(recusa(`SELECT CODEMP, SUM(VLREVENTO) T, TELEFONE X FROM TFPFOL GROUP BY CODEMP ${G}`)?.startsWith('RECUSADO'), true, 'outro dado pessoal continua conferido');

// CID é doença na folha e cidade no resto
assert.match(recusa('SELECT CODFUNC, CID FROM TFPOCO'), /sensível/);
assert.equal(recusa('SELECT C.NOMECID CID FROM TSICID C'), null);

// nomes reais que escapavam
for (const n of ['VRSALFX', 'REMUNBASE', 'REMUNERAMESANT', 'VLRCALCULO', 'VLRPENSAO', 'VRRENDTRIB13', 'VRBCCPMENSAL', 'NISTRAB', 'NIS', 'NIT', 'NROCTPS', 'UFCTPS', 'NUMCPF', 'DIRFCPF', 'AD_CGCCPFTRF', 'CGCCPFCED', 'IDENTCPFCNPJ', 'PPRCPFCNPJ', 'NMERODOCNPJCPF', 'TITELEITORAL', 'NRORESERVISTA', 'SALHORA', 'SALBASE', 'SALBASEANT']) assert.ok(isPersonalField(n), n);
for (const n of ['ORIENTACAOSEXUAL', 'TRAVESTITRANSEXUAL', 'APRENDIZGRAVIDA', 'NMSOCIAL', 'NOMESOCIAL', 'DTLAUDOMOLESTIA', 'DTMOLESTIAGRAVE', 'VRRENDMOLEGRAVE', 'DESCLESAO', 'CODNATLESAO', 'ASO_RESASO', 'TPSANG', 'CODRACA', 'CODEXAME', 'CODAFAST', 'CODSINDICAL', 'CNPJSINDIC', 'SINDICALIZADO']) assert.ok(isSensitiveField(n), n);
// parecidos do dia a dia
for (const n of ['SALANT', 'SALREF', 'SALBASEICMS', 'VLRSALANT', 'SINDICO', 'EDGSINDICO', 'EXAMEQUALIDADE', 'AFASTADOR', 'RAZAOSOCIAL', 'SITESOCIAL', 'AD_CAPITALSOCIAL', 'CID', 'VLRNOTA', 'VLRMOV', 'VALOR', 'TOTAL', 'VLRBRUTO', 'VLRDESC', 'VLRLIQ', 'VLRBASEICMS', 'PISPROPFRETE', 'ALIQ_PIS_PERC', 'VL_PIS_ST', 'DTALTCPF', 'BLOQCADCPF', 'SENHANUNCAEXPIRA', 'UNIT', 'TENIS']) assert.ok(!isPersonalField(n) && !isSensitiveField(n), n);

// PIS devolvido como decimal é o número do trabalhador; imposto continua aparecendo
for (const v of ['12056412540.0', '12056412540.00', '12056412540,00', '1205641254.0', '120.564.125,00'.replace('120', '12.056')]) assert.ok(maskText(JSON.stringify({ PIS: v })).includes(MASK), v);
for (const v of ['1650.00', '1.234.567,00', '1234567.89', '0.0']) assert.ok(!maskText(JSON.stringify({ PIS: v })).includes(MASK), v);

// desligada: nada muda. Texto grande não trava o gateway.
assert.equal(recusaDaProtecao('mge_dbexplorer_query', { sql: 'SELECT VLREVENTO X FROM TFPFOL' }, { mascarar: false, bloquear: false }), null);
for (const t of [`SELECT ${'SUM('.repeat(20_000)} FROM TFPFOL`, `SELECT SUM(${'A '.repeat(40_000)}) FROM TFPFOL ${G}`, `SELECT ${'SUM(VLREVENTO) T, '.repeat(5000)} 1 FROM TFPFOL ${G}`, `SELECT SUM(VLREVENTO) ${' '.repeat(90_000)}T FROM TFPFOL ${G}`, `SELECT 1 FROM TFPFOL WHERE ${'A.'.repeat(45_000)}`]) {
    const i = Date.now(); recusa(t); assert.ok(Date.now() - i < 1500, `${t.slice(0, 40)}: ${Date.now() - i} ms`);
}
assert.ok(BLOQUEADO);
console.log('lgpd-folha: ok');
