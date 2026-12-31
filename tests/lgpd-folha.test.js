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
for (const entityName of ['TFPAuditaAlteracaoSalarial', 'RemuneracaoTrabalhador', 'EventosFolha', 'S1200_DMDEV_DRPA']) assert.match(await chama('mge_crud_find', { entityName, fields: ['SALANT'] }, '{"SALANT":"5000.5","VALOR":"10.5"}'), /^\{\s*"SALANT": "\[protegido\]",\s*"VALOR": "\[protegido\]"/, entityName);
// os mesmos nomes fora da folha continuam aparecendo
assert.deepEqual(await sql('SELECT CODPARC, VLRMOV, VALOR, SALANT FROM TGFMMS', ['CODPARC', 'VLRMOV', 'VALOR', 'SALANT'], [7, 1.5, 2.5, 3.5]), [[7, 1.5, 2.5, 3.5]]);
assert.deepEqual(await sql('SELECT CODPARC, SUM(VLRNOTA) TOTAL FROM TGFCAB GROUP BY CODPARC', ['CODPARC', 'TOTAL'], [7, 900]), [[7, 900]]);
assert.deepEqual(JSON.parse(await chama('mge_crud_find', { entityName: 'Produto', fields: ['VALOR'], criterioFields: { REFERENCIA: 'S1200' } }, '{"VALOR":"9.5"}')), { VALOR: '9.5' }, 'código de produto não é entidade da folha');

// total por grupo de 5 pessoas ou mais: liberado
const G = 'HAVING COUNT(DISTINCT CODFUNC) >= 5';
for (const q of [`SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODEMP ${G}`, `SELECT CODEMP, SUM(VLREVENTO) AS TOTAL FROM TFPFOL GROUP BY CODEMP ${G} ORDER BY 2 DESC`,
    'SELECT F.CODDEP, SUM(NVL(L.VLREVENTO,0) * L.TIPEVENTO) TOTAL FROM TFPFOL L JOIN TFPFUN F ON F.CODFUNC = L.CODFUNC AND F.CODEMP = L.CODEMP GROUP BY F.CODDEP HAVING COUNT(DISTINCT L.CODFUNC) > 4',
    `SELECT L.CODEMP, SUM(L.VLREVENTO) TOTAL FROM TFPFOL L GROUP BY L.CODEMP ${G}`,
    `SELECT CODEMP, SUM(VLRMOV) TOTAL FROM TFPMOV WHERE REFERENCIA >= '01/01/2026' GROUP BY CODEMP ${G}`, `SELECT CODEMP, SUM(SALBASE) TOTAL, COUNT(DISTINCT CODFUNC) QTD FROM TFPBAS GROUP BY CODEMP ${G}`]) {
    assert.deepEqual(await sql(q, ['GRUPO', 'TOTAL'], [1, 90000.5]), [[1, 90000.5]], q);
}
// tudo o que ainda mostraria o valor de uma pessoa: recusado
for (const q of ['SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODEMP', 'SELECT CODFUNC, SUM(VLREVENTO) T FROM TFPFOL GROUP BY CODFUNC',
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

// total legítimo com EXTRACT, FETCH e filtro que não escolhe pessoa
for (const q of [`SELECT EXTRACT(MONTH FROM REFERENCIA) MES, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY EXTRACT(MONTH FROM REFERENCIA) ${G}`, `SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL WHERE CODFUNC > 0 GROUP BY CODEMP ${G}`,
    `SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODEMP ${G} FETCH FIRST 5 ROWS ONLY`]) assert.equal(recusa(q), null, q);
// a contagem precisa ser da mesma tabela do valor: aqui 6 pessoas são contadas e só uma tem o evento
for (const q of ["SELECT D.DESCRDEP, SUM(L.VLREVENTO) T FROM TFPDEP D INNER JOIN TFPFUN F ON F.CODDEP = D.CODDEP LEFT JOIN TFPFOL L ON L.CODEMP = F.CODEMP AND L.CODFUNC = F.CODFUNC AND L.CODEVENTO = 300 GROUP BY D.DESCRDEP HAVING COUNT(DISTINCT F.CODFUNC) >= 5",
    'SELECT L.CODFUNC, SUM(L.VLREVENTO) TOTAL FROM TFPFOL L JOIN TFPFUN F ON F.CODEMP = L.CODEMP GROUP BY L.CODFUNC HAVING COUNT(DISTINCT F.CODFUNC) >= 5', `SELECT CODDEP, SUM(VLREVENTO) TOTAL FROM TFPFUN LEFT JOIN TFPFOL USING (CODFUNC) GROUP BY CODDEP ${G}`,
    `SELECT CODDEP, SUM(VLREVENTO) TOTAL FROM TFPFUN F, TFPFOL L GROUP BY CODDEP ${G}`, `SELECT CODEMP, SUM(VLREVENTO) TOTAL, EXTRACT(MONTH FROM MAX(DTREF)) M, MAX(VLRMOV) V2 FROM TFPMOV GROUP BY CODEMP ${G}`]) assert.match(recusa(q) ?? 'passou', /valores da folha por funcionário/, q);

// serviço genérico em XML reconhece a entidade da folha
for (const payload of ['<r><dataSet rootEntity="MovimentoPessoal"><entity path=""><fieldset list="CODFUNC,VLRMOV"/></entity></dataSet></r>', "<r><entity name='MovimentoPessoal'><field name=\"VLRMOV\"/></entity></r>", '<r><rootEntity>MovimentoPessoal</rootEntity></r>', '{"dataSet":{"rootEntity":"MovimentoPessoal"}}']) {
    assert.match(await chama('mge_generic_raw_service', { serviceName: 'CRUDServiceProvider.loadRecords', payload }, '<r><CODFUNC>7</CODFUNC><VLRMOV>5000.5</VLRMOV></r>'), /<CODFUNC>7<\/CODFUNC><VLRMOV>\[protegido\]/, payload);
}
assert.match(recusaDaProtecao('mge_generic_raw_service', { payload: '<r><dataSet rootEntity="RegistroOcorrencia"><fieldset list="CODFUNC,CID"/></dataSet></r>' }, { mascarar: true, bloquear: true }), /sensível/);
// contagem não é valor da folha, nem no resumo do WhatsApp
assert.deepEqual(await sql('SELECT COUNT(*) TOTAL FROM TFPFOL', ['TOTAL'], [123]), [[123]]);
assert.equal(JSON.parse(await chama('mge_crud_resumir', { rootEntity: 'MovimentoPessoal' }, '{"totais":{"contagem":2,"soma":{"VLRMOV":9000}}}')).totais.contagem, 2);
assert.equal(JSON.parse(await chama('mge_crud_resumir', { rootEntity: 'MovimentoPessoal' }, '{"totais":{"contagem":2,"soma":{"VLRMOV":9000}}}')).totais.soma.VLRMOV, MASK);
for (const q of ['SELECT CODFUNC, TOTAL FROM TFPNEWMED', 'SELECT CODFUNC, MEDIA TOTAL FROM TFPNEWMED']) assert.deepEqual(await sql(q, ['CODFUNC', 'TOTAL'], [7, 5000]), [[7, MASK]], 'médias da folha');
// relatório de verdade: somar valor da folha esconde o total e tudo o que permite calculá-lo; contar pessoas, não
import { montarRelatorio, validarRelatorio } from '../core/relatorio.js';
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }; // ms de processador: máquina ocupada não conta
const xmlDe = (cs, rows) => `<?xml version="1.0"?><serviceResponse status="1"><responseBody><entities total="${rows.length}" totalPages="1" hasMoreResult="false"><metadata><fields>${cs.map((c) => `<field name="${c}"/>`).join('')}</fields></metadata>${rows.map((r) => `<entity>${r.map((v, i) => `<f${i}>${v}</f${i}>`).join('')}</entity>`).join('')}</entities></responseBody></serviceResponse>`;
const io = { chave: async () => ({ campos: ['CODFUNC'], numerica: true }), loadRecords: async (x) => { const cs = (/fieldset list="([^"]+)"/.exec(x)?.[1] ?? '').split(',').map((c) => c.trim()); return xmlDe(cs, [7, 8].map((i) => cs.map((c) => ({ CODFUNC: i, CODDEP: i, VLRMOV: 5000.5, VLRNOTA: 5000.5, REFERENCIA: '01/11/2026' })[c] ?? '1'))); } };
const relatorio = async (args) => { const v = validarRelatorio({ titulo: 'R', criteriaExpression: 'this.CODEMP = 1', ...args }); assert.ok(!v.erro, v.erro); const { resumo } = await montarRelatorio(v, io, {}); return [resumo, JSON.parse(await chama('mge_relatorio_gerar', args, JSON.stringify(resumo)))]; };
for (const extra of [{}, { evolucaoPor: 'REFERENCIA:mes' }, { agruparPor: ['CODDEP'] }, { meta: 20000 }]) {
    const [cru, visto] = await relatorio({ rootEntity: 'MovimentoPessoal', somar: ['VLRMOV'], ...extra });
    assert.equal(cru.total, 10001); assert.equal(visto.total, MASK); assert.equal(visto.registros, 2);
    assert.doesNotMatch(JSON.stringify(visto), /10001|5000|9999|50%/, JSON.stringify(extra));
}
for (const args of [{ rootEntity: 'MovimentoPessoal' }, { rootEntity: 'MovimentoPessoal', agruparPor: ['CODDEP'] }, { rootEntity: 'CabecalhoNota', somar: ['VLRNOTA'], agruparPor: ['CODDEP'], meta: 20000 }]) { const [cru, visto] = await relatorio(args); assert.deepEqual(visto, cru); }
{ const t = await chama('mge_relatorio_gerar', { rootEntity: 'MovimentoPessoal', somar: ['VLRMOV'] }, '{"avisos":["Em 2025, R$ 5.000,50 são de quem não aparece neste período."],"comparacao":{"total":5000.5,"variacao":"+10%"}}'); assert.doesNotMatch(t, /5\.000|5000|10%/); }
// venda por vendedor, com o nome do funcionário, não é folha
assert.deepEqual(await sql('SELECT F.NOMEFUNC, SUM(C.VLRNOTA) VENDAS FROM TGFCAB C JOIN TGFVEN V ON V.CODVEND = C.CODVEND JOIN TFPFUN F ON F.CODFUNC = V.CODFUNC GROUP BY F.NOMEFUNC', ['NOMEFUNC', 'VENDAS'], ['ANA', 900.5]), [['ANA', 900.5]]);
assert.deepEqual(await sql('SELECT D.DESCRDEP, C.VLRNOTA FROM TGFCAB C JOIN TFPDEP D ON D.CODDEP = C.CODCENCUS', ['DESCRDEP', 'VLRNOTA'], ['A', 900.5]), [['A', 900.5]]);
assert.ok(!isPersonalField('VRLIQ') && !isPersonalField('VLRBOLSA') && isPersonalField('VRLIQ', true) && !isSensitiveField('EMPRESASORIGEM'));

// CID é doença na folha e cidade no resto
assert.match(recusa('SELECT CODFUNC, CID FROM TFPOCO'), /sensível/);
assert.equal(recusa('SELECT C.NOMECID CID FROM TSICID C'), null);

// nomes reais que escapavam
for (const n of ['VRSALFX', 'REMUNBASE', 'REMUNERAMESANT', 'VLRPENSAO', 'VRRENDTRIB13', 'VRBCCPMENSAL', 'NISTRAB', 'NIS', 'NIT', 'NROCTPS', 'UFCTPS', 'NUMCPF', 'DIRFCPF', 'AD_CGCCPFTRF', 'CGCCPFCED', 'IDENTCPFCNPJ', 'PPRCPFCNPJ', 'NMERODOCNPJCPF', 'TITELEITORAL', 'NRORESERVISTA', 'SALHORA', 'SALBASE', 'SALBASEANT']) assert.ok(isPersonalField(n), n);
for (const n of ['ORIENTACAOSEXUAL', 'TRAVESTITRANSEXUAL', 'APRENDIZGRAVIDA', 'NMSOCIAL', 'NOMESOCIAL', 'DTLAUDOMOLESTIA', 'DTMOLESTIAGRAVE', 'VRRENDMOLEGRAVE', 'DESCLESAO', 'CODNATLESAO', 'ASO_RESASO', 'TPSANG', 'CODRACA', 'CODEXAME', 'CODAFAST', 'CODSINDICAL', 'CNPJSINDIC', 'SINDICALIZADO']) assert.ok(isSensitiveField(n), n);
// parecidos do dia a dia
for (const n of ['SALANT', 'SALREF', 'SALBASEICMS', 'VLRSALANT', 'SINDICO', 'EDGSINDICO', 'EXAMEQUALIDADE', 'AFASTADOR', 'RAZAOSOCIAL', 'SITESOCIAL', 'AD_CAPITALSOCIAL', 'CID', 'VLRNOTA', 'VLRMOV', 'VALOR', 'TOTAL', 'VLRBRUTO', 'VLRDESC', 'VLRLIQ', 'VLRBASEICMS', 'PISPROPFRETE', 'ALIQ_PIS_PERC', 'VL_PIS_ST', 'DTALTCPF', 'BLOQCADCPF', 'SENHANUNCAEXPIRA', 'UNIT', 'TENIS']) assert.ok(!isPersonalField(n) && !isSensitiveField(n), n);

// PIS devolvido como decimal é o número do trabalhador; imposto continua aparecendo
for (const v of ['12056412540.0', '12056412540.00', '12056412540,00', '1205641254.0', '120.564.125,00'.replace('120', '12.056')]) assert.ok(maskText(JSON.stringify({ PIS: v })).includes(MASK), v);
for (const v of ['1650.00', '1.234.567,00', '1234567.89', '0.0']) assert.ok(!maskText(JSON.stringify({ PIS: v })).includes(MASK), v);

// desligada: nada muda. Texto grande não trava o gateway.
assert.equal(recusaDaProtecao('mge_dbexplorer_query', { sql: 'SELECT VLREVENTO X FROM TFPFOL' }, { mascarar: false, bloquear: false }), null);
for (const t of [`SELECT ${'SUM('.repeat(20_000)} FROM TFPFOL`, `SELECT SUM(${'A '.repeat(40_000)}) FROM TFPFOL ${G}`, `SELECT ${'SUM(VLREVENTO) T, '.repeat(5000)} 1 FROM TFPFOL ${G}`, `SELECT SUM(VLREVENTO) ${' '.repeat(90_000)}T FROM TFPFOL ${G}`, `SELECT 1 FROM TFPFOL WHERE ${'A.'.repeat(45_000)}`, `SELECT SUM(VLREVENTO) T FROM TFPFOL WHERE ${'A.'.repeat(45_000)}X=1 ${G}`, `SELECT SUM(VLREVENTO) T FROM TFPFOL WHERE 1 = ${'A . '.repeat(22_000)}X ${G}`, `SELECT SUM(VLREVENTO) T FROM TFPFOL WHERE 1 =${' '.repeat(90_000)}X ${G}`, `SELECT SUM(VLREVENTO) T FROM TFPFOL WHERE ${'='.repeat(90_000)}X ${G}`]) {
    const i = cpu(); recusa(t); assert.ok(cpu() - i < 1500, `${t.slice(0, 40)}: ${Math.round(cpu() - i)} ms`);
}
assert.ok(BLOQUEADO);
console.log('lgpd-folha: ok');
