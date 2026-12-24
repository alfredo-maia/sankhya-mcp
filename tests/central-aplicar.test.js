// Filtro da Central de Certificações (#161): o SQL reescrito roda de verdade no SQLite e é comparado
// com o que a pessoa pode ver. Filha, neta, cruzamento, dono vazio, tentativas de escapar, cadastro.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { criarFonteCadeia } from '../core/central-cadeia-source.js';
import { aplicarCentral, avisoFiltro } from '../core/central-aplicar.js';

Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only', SANKHYA_BASE_URL: 'http://127.0.0.1:9' });
const { criterioComLigacoes } = await import('../tools/crud-resumo.js');

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE TGFITR (CODREGRA INT, CODINSTPRINC INT, CODINSTPRINCFIN INT, CODINSTSECINI INT, CODINSTSECFIN INT, ATIVO TEXT);
INSERT INTO TGFITR VALUES (1,1,2,NULL,NULL,'S'),(2,900,900,NULL,NULL,'S');
CREATE TABLE TGFCAB (NUNOTA INT, CODEMP INT, CODTIPOPER INT, CODPARC INT, VLRNOTA INT, CHAVENFE TEXT, CODCENCUS INT, CODNAT INT, CODPROJ INT);
INSERT INTO TGFCAB VALUES (1,1,800,5,10,'${'1'.repeat(44)}',0,0,0),(2,2,900,5,20,NULL,0,0,0),(3,3,800,6,40,'${'3'.repeat(44)}',0,0,0);
CREATE TABLE TGFITE (NUNOTA INT, SEQUENCIA INT, CODEMP INT, CODLOCALORIG INT, CODPROD INT);
INSERT INTO TGFITE VALUES (1,1,1,0,7),(2,1,2,0,7),(3,1,3,0,7);
CREATE TABLE TGFVAR (NUNOTA INT, SEQUENCIA INT, NUNOTAORIG INT, SEQUENCIAORIG INT);
INSERT INTO TGFVAR VALUES (1,1,2,1),(1,1,3,1),(3,1,1,1);
CREATE TABLE TGFFIN (NUFIN INT, NUNOTA INT, CODEMP INT, CODTIPOPER INT, CODPARC INT, CODCENCUS INT, CODNAT INT, CODPROJ INT, CODCTABCOINT INT);
INSERT INTO TGFFIN VALUES (11,1,1,800,5,0,0,0,0),(13,3,3,800,6,0,0,0,0),(14,NULL,1,800,5,0,0,0,0);
CREATE TABLE TGFFRE (NUACERTO INT, NUNOTA INT, NUFIN INT, NUFINORIG INT);
INSERT INTO TGFFRE VALUES (1,1,11,NULL),(2,1,13,NULL),(3,3,11,NULL),(4,NULL,11,13),(5,1,NULL,NULL);
CREATE TABLE TGFPAR (CODPARC INT, NOMEPARC TEXT, CODEMP INT, CODPARCMATRIZ INT, CODCTABCOINT INT); INSERT INTO TGFPAR VALUES (5,'A',1,5,0),(6,'B',2,6,0);
CREATE TABLE TGFVEI (CODVEICULO INT, PLACA TEXT); INSERT INTO TGFVEI VALUES (1,'X'),(2,'Y');
CREATE TABLE AD_FILHA (NUNOTA INT, ITEM INT); INSERT INTO AD_FILHA VALUES (1,1),(3,1);
CREATE TABLE DUAL (X INT); INSERT INTO DUAL VALUES (1);
CREATE TABLE TGFNFE (NUNOTA INT); INSERT INTO TGFNFE VALUES (1),(3);
CREATE TABLE TSIEMP (CODEMP INT); INSERT INTO TSIEMP VALUES (1),(2),(3);`);
const regra = (codRegra, tipo, instPrinc, x = {}) => ({ codRegra, tipo, instPrinc, instSec: null, ativo: true, filtrar: true, itensAtivos: 1, ...x });
const EMP = [regra(1, 'P', 'Empresa')], TOP = [regra(2, 'R', 'TOP')], PARC = [regra(1, 'P', 'Parceiro')];
const ERP = {
    TDDLIG: [{ TORIG: 'TGFCAB', TDEST: 'AD_FILHA', NUINSTORIG: 1, NUINSTDEST: 2, INSERIR: 'S', CORIG: 'NUNOTA', CDEST: 'NUNOTA' }],
    PK: [{ TAB: 'TGFCAB', COL: 'NUNOTA' }, { TAB: 'AD_FILHA', COL: 'NUNOTA' }, { TAB: 'AD_FILHA', COL: 'ITEM' }],
    TIPO: { AD_FILHA: 'TABLE', AD_VISAO: 'VIEW', AD_SOLTA: 'TABLE' },
};
let falha = null; let lidos = [];
const selErp = async (sql) => {
    lidos.push(sql);
    if (falha?.test(sql)) throw new Error('fora do ar');
    if (/OBJECT_TYPE AS TIPO/.test(sql)) { const t = /OBJECT_NAME = '(\w+)'/.exec(sql)[1]; return ERP.TIPO[t] ? [{ TIPO: ERP.TIPO[t] }] : []; }
    if (/FROM TDDLIG/.test(sql)) return /'AD_FILHA'/.test(sql) ? ERP.TDDLIG : [];
    if (/CONSTRAINT_TYPE = 'R'/.test(sql)) return [];
    if (/CONSTRAINT_TYPE = 'P'/.test(sql)) return ERP.PK;
    if (/CURRENT_SCHEMA/.test(sql)) return [{ N: 'SANKHYA' }];
    if (/OBJECT_TYPE IN \('FUNCTION'/.test(sql)) return [{ N: 'MINHA_FUNCAO' }];
    if (/^SELECT COUNT\(\*\) AS TODAS/.test(sql)) return db.prepare(sql).all();
    throw new Error('SQL inesperado ' + sql);
};
const ENT = { CabecalhoNota: 'TGFCAB', ItemNota: 'TGFITE', Parceiro: 'TGFPAR', Financeiro: 'TGFFIN', Empresa: 'TSIEMP', AcertoFrete: 'TGFFRE' };
const chama = (name, args, regras = EMP, o = {}) => aplicarCentral({ name, args, codUsu: 7, cadeia: criarFonteCadeia(selErp, { banco: 'oracle' }), sel: selErp,
    certificacao: { regras: async () => regras, parametros: async () => ({ variante: 'nova', versao: '4.36b1', composta: false, visualizaNulo: false, ...o.par }) },
    tabelaDaEntidade: async (e) => ENT[e] ?? null, ...o });
const roda = async (sql, regras, o) => {
    const r = await chama('mge_dbexplorer_query', { sql }, regras, o);
    assert.ok(!r?.recusa, r?.recusa);
    return db.prepare(r ? r.args.sql : sql).all().map((l) => Object.values(l)).map((l) => (l.length === 1 ? l[0] : l));
};
const recusa = async (sql, re, regras) => { const r = await chama('mge_dbexplorer_query', { sql }, regras); assert.match(r?.recusa ?? 'PASSOU: ' + JSON.stringify(r), re, sql); };

// ── consulta SQL ──
assert.deepEqual(await roda('SELECT SUM(VLRNOTA) FROM TGFCAB'), [30]);
assert.deepEqual(await roda('SELECT C.NUNOTA FROM TGFCAB C WHERE C.NUNOTA > 0 ORDER BY 1'), [1, 2]);
assert.deepEqual(await roda('SELECT TGFCAB.NUNOTA FROM TGFCAB ORDER BY 1'), [1, 2], 'sem apelido, o nome da tabela continua valendo');
assert.deepEqual(await roda('SELECT AS1.NUNOTA FROM TGFCAB AS AS1 ORDER BY 1'), [1, 2]);
assert.deepEqual(await roda('SELECT I.NUNOTA FROM TGFITE I ORDER BY 1', TOP), [1, 3], 'item não tem TOP: segue a nota');
assert.deepEqual(await roda('SELECT NUNOTA, NUNOTAORIG FROM TGFVAR'), [[1, 2]], 'cruzamento: as duas notas visíveis');
assert.deepEqual(await roda('SELECT NUACERTO FROM TGFFRE ORDER BY 1'), [1, 5], 'todos os donos preenchidos; vazio passa');
assert.deepEqual(await roda('SELECT NUNOTA FROM AD_FILHA'), [1], 'tabela do cliente: cadeia lida do dicionário');
assert.deepEqual(await roda('SELECT PLACA FROM TGFVEI ORDER BY 1'), ['X', 'Y'], 'tabela fora da regra não muda');
assert.deepEqual(await roda('SELECT P.NOMEPARC, C.NUNOTA FROM TGFPAR P LEFT JOIN TGFCAB C ON C.CODPARC = P.CODPARC ORDER BY 1, 2'), [['A', 1], ['A', 2], ['B', null]]);
for (const q of ['WITH X AS (SELECT * FROM TGFCAB) SELECT NUNOTA FROM X ORDER BY 1', 'SELECT NUNOTA FROM (SELECT * FROM TGFCAB) ORDER BY 1', 'SELECT NUNOTA FROM TGFPAR P JOIN TGFCAB C ON C.CODPARC = P.CODPARC ORDER BY 1',
    'SELECT C.NUNOTA FROM TGFPAR P JOIN TGFPAR Q ON Q.CODPARC = P.CODPARC, TGFCAB C WHERE C.CODPARC = P.CODPARC ORDER BY 1', 'SELECT NUNOTA FROM (TGFCAB C INNER JOIN TGFPAR P ON P.CODPARC = C.CODPARC) ORDER BY 1',
    'SELECT NUNOTA FROM TGFCAB WHERE NUNOTA = 1 UNION SELECT NUNOTA FROM TGFCAB ORDER BY 1', 'SELECT NUNOTA /* FROM X */ FROM "TGFCAB" -- fim', "SELECT NUNOTA FROM TGFCAB WHERE 'a--b' = 'a--b' OR 1 = 1 ORDER BY 1",
    'SELECT NUNOTA FROM tgfcab ORDER BY 1', 'SELECT NUNOTA FROM TGFPAR P CROSS JOIN TGFCAB WHERE P.CODPARC = 5 ORDER BY 1']) {
    assert.deepEqual(await roda(q), [1, 2], q);
}
assert.deepEqual(await roda('SELECT (SELECT COUNT(*) FROM TGFCAB) N FROM TSIEMP'), [2, 2], 'subconsulta no SELECT e a própria empresa');
let r = await chama('mge_dbexplorer_query', { sql: 'SELECT C.NUNOTA FROM SANKHYA.TGFCAB C WITH (NOLOCK) WHERE C.NUNOTA = 1' });
assert.match(r.args.sql, /\(SELECT CCT\.\* FROM SANKHYA\.TGFCAB CCT WITH \(NOLOCK\) WHERE [\s\S]+\) C +WHERE C\.NUNOTA = 1$/);
r = await chama('mge_dbexplorer_query', { sql: 'SELECT C.NUNOTA FROM TGFCAB C (NOLOCK)' }); assert.match(r.args.sql, /CCT WITH \(NOLOCK\) WHERE/);
assert.deepEqual(r.filtrou, [{ tabela: 'TGFCAB', instancias: ['Empresa'] }]); assert.match(avisoFiltro(r.filtrou), /TGFCAB por Empresa.*Totais/);
await recusa('SELECT MINHA_FUNCAO(1) FROM DUAL', /função/); await recusa('SELECT MINHA_FUNCAO FROM DUAL', /função/); await recusa("SELECT DBMS_XMLGEN.GETXML('select * from tgfcab') FROM DUAL", /função/);
await recusa('WITH A AS (SELECT * FROM TGFCAB), TGFCAB AS (SELECT * FROM TGFPAR) SELECT NUNOTA FROM A', /nome de uma tabela/); await recusa('SELECT * FROM AD_VISAO', /visão/); await recusa('SELECT * FROM NAOEXISTE', /não foi reconhecida/); await recusa('SELECT * FROM TGFCAB@OUTRO', /outro banco/);
await recusa('SELECT * FROM TABLE(F())', /não dá para conferir/); await recusa('SELECT 1 FROM TSIEMP; SELECT * FROM TGFCAB', /mais de um comando/); await recusa('WITH FUNCTION F RETURN NUMBER IS BEGIN RETURN 1; END; SELECT F FROM DUAL', /RECUSADO/);

await recusa('SELECT * FROM TGFLIV', /TGFLIV/, PARC); await recusa('SELECT * FROM TPRIPROC', /TPRIPROC/); await rec({ service: 'x' }, /genérico/, EMP, 'mge_generic_raw_service');

// ── achados da revisão: o banco e o leitor têm de separar as palavras do mesmo jeito ──
for (const q of ['SELECT NUNOTA FROM"TGFCAB" ORDER BY 1', 'SELECT NUNOTA FROM[TGFCAB] ORDER BY 1', 'SELECT C.NUNOTA FROM DUAL D JOIN"TGFCAB"C ON 1=1 ORDER BY 1', 'SELECT C.NUNOTA FROM DUAL "WHERE", TGFCAB C ORDER BY 1',
    'SELECT C.NUNOTA FROM DUAL [WHERE], TGFCAB C ORDER BY 1', 'SELECT C.NUNOTA FROM DUAL D JOIN (SELECT 1 "START" FROM DUAL) S ON "START" = 1, TGFCAB C ORDER BY 1', 'SELECT NUNOTA FROM TGFCAB AS "Vendas do Mês" ORDER BY 1',
    'WITH X (N) AS (SELECT NUNOTA FROM TGFCAB) SELECT N FROM X ORDER BY 1', 'SELECT DISTINCT C.NUNOTA FROM TGFCAB C, (SELECT 1 V) AS DT WHERE DT.V = 1 ORDER BY 1']) assert.deepEqual(await roda(q), [1, 2], q);
assert.deepEqual(await roda('SELECT NUNOTA FROM TGFNFE'), [1], 'XML da nota segue a nota');
for (const q of ['SELECT NUNOTA, 1dFROM TGFCAB', 'SELECT NUNOTA, 1eFROM TGFCAB', "SELECT 1 /* /* */ ' */ , NUNOTA FROM TGFCAB -- '", 'SELECT NUNOTA FROM TGFCAB FOR SYSTEM_TIME ALL, TGFFIN F']) await recusa(q, /não dá para conferir/);
{ const x = await chama('mge_dbexplorer_query', { sql: "SELECT 1 AS [a]]'], NUNOTA FROM TGFCAB -- '" }); assert.match(x.args.sql, /CCT/); }
for (const q of ['SELECT * FROM OUTRO.dbo.TGFITE', 'SELECT * FROM HOMOLOG.TGFITE', 'SELECT * FROM OUTRO..TGFCAB']) await recusa(q, /outro banco ou esquema/);
for (const q of ['SELECT dbo.[FN SALDO](1) FROM TSIEMP', 'SELECT "Minha Função"(1) FROM DUAL', 'SELECT dbo.FN_SALDÇ(1) FROM TSIEMP']) await recusa(q, /função/);
for (const q of ['SELECT * FROM TGFCAB PARTITION (P1) C', 'SELECT * FROM TGFCAB AS OF TIMESTAMP (SYSDATE - 1)', 'SELECT * FROM TGFCAB PIVOT (SUM(VLRNOTA) FOR CODEMP IN (1)) P']) await recusa(q, /não pode ser filtrado|não dá para conferir/);
for (const q of ['SELECT C.NUNOTA FROM TGFCAB C, TGFPAR P WHERE P.CODPARC(+) = C.CODPARC', "SELECT STUFF((SELECT ',' + X.NOMEPARC FROM TGFPAR X FOR XML PATH(''), TYPE).value('.', 'VARCHAR(99)'), 1, 1, '') FROM TSIEMP", 'SELECT XMLAGG(XMLELEMENT(E, NOMEPARC)) FROM TGFPAR',
    'SELECT DT.N FROM (VALUES (1), (2)) AS DT(N), TGFCAB C', 'SELECT C.ROWID FROM TGFCAB C WHERE ROWNUM <= 5']) { const x = await chama('mge_dbexplorer_query', { sql: q }); assert.ok(x?.args, q + ' ' + x?.recusa); }

// ── quem não é tocado, e falha ──
lidos = [];
for (const rs of [[], [regra(1, 'P', 'Empresa', { filtrar: false })], [regra(1, 'P', 'Empresa', { ativo: false })]]) assert.equal(await chama('mge_dbexplorer_query', { sql: 'SELECT * FROM TABLE(F())' }, rs), null);
assert.equal(await chama('mge_dbexplorer_query', { sql: 'SELECT * FROM TGFCAB' }, EMP, { codUsu: 0 }), null); assert.equal(await chama('mge_guia', {}), null); assert.equal(lidos.length, 0);
assert.match((await chama('mge_dbexplorer_query', { sql: 'SELECT 1 FROM TGFCAB' }, EMP, { codUsu: null })).recusa, /não está confirmado/);
assert.match((await chama('mge_dbexplorer_query', { sql: 'SELECT 1 FROM TGFCAB' }, EMP, { par: { variante: null } })).recusa, /versão/);
falha = /OBJECT_TYPE IN/; assert.match((await chama('mge_dbexplorer_query', { sql: 'SELECT 1 FROM TGFCAB' })).recusa, /tentar de novo/); falha = null;

// ── cadastro ──
const cad = async (rootEntity, criteriaExpression, regras, tab) => {
    const x = await chama('mge_crud_load_records', { rootEntity, criteriaExpression, fieldset: '*' }, regras); assert.ok(!x?.recusa, x?.recusa);
    const crit = x ? x.args.criteriaExpression : criteriaExpression;
    // o filho ainda traduz ligações do critério: o filtro tem de passar intacto
    const t = await criterioComLigacoes(crit, rootEntity, async () => { throw new Error('não há ligação no filtro'); }); assert.equal(t.expressao, crit, t.erro);
    return db.prepare(`SELECT * FROM ${tab} AS this ${crit ? `WHERE ${crit}` : ''}`).all().map((l) => l.NUNOTA);
};
assert.deepEqual(await cad('CabecalhoNota', '', EMP, 'TGFCAB'), [1, 2]);
assert.deepEqual(await cad('CabecalhoNota', 'this.NUNOTA = 1 OR 1 = 1', EMP, 'TGFCAB'), [1, 2], 'OR da pessoa não escapa');
assert.deepEqual(await cad('ItemNota', 'this.SEQUENCIA = 1', TOP, 'TGFITE'), [1, 3]);
assert.deepEqual(await cad('CabecalhoNota', 'this.NUNOTA IN (SELECT NUNOTA FROM TGFITE)', TOP, 'TGFCAB'), [1, 3]);
async function rec (args, re, regras, name = 'mge_crud_load_records') { assert.match((await chama(name, args, regras))?.recusa ?? 'PASSOU', re, JSON.stringify(args)); }
for (const c of ['1 = 1) OR (1 = 1', '1 = 1 --', '1 = 1 /* x */', '(1 = 1']) await rec({ rootEntity: 'CabecalhoNota', criteriaExpression: c }, /não dá para conferir/);
await rec({ rootEntity: 'CabecalhoNota', criteriaExpression: "EXISTS(SELECT 1 AS [a]]'])) OR (EXISTS(SELECT 1 AS [b]]'])" }, /não dá para conferir/);
for (const fieldset of ['NUFIN,CabecalhoNota.*', 'CabecalhoNota .VLRNOTA']) await rec({ rootEntity: 'Financeiro', criteriaExpression: '', fieldset }, /CabecalhoNota/);
await rec({ rootEntity: 'Parceiro', criteriaExpression: '', fieldset: 'CODPARC,CabecalhoNota.VLRNOTA' }, /CabecalhoNota/);
await rec({ rootEntity: 'Financeiro', criteriaExpression: '', fieldset: 'NUFIN,CabecalhoNota.VLRNOTA' }, /CabecalhoNota/);
assert.ok((await chama('mge_crud_load_records', { rootEntity: 'ItemNota', criteriaExpression: '', fieldset: 'NUNOTA,CabecalhoNota.VLRNOTA' })).args, 'a nota é dona do item');
await rec({ rootEntity: 'CabecalhoNota', criteriaExpression: '', ordenarPor: '(SELECT 1 FROM TGFFIN)' }, /subconsulta/);
await rec({ entityName: 'CabecalhoNota', fields: ['NUNOTA'] }, /mge_crud_load_records/, EMP, 'mge_crud_find');
assert.equal(await chama('mge_crud_find', { entityName: 'Parceiro', fields: ['NOMEPARC'] }), null);
assert.equal((await chama('mge_crud_load_records', { rootEntity: 'CabecalhoNota', criteriaExpression: '', fieldset: 'NUNOTA,Empresa.NOMEFANTASIA' })).recusa, undefined);

// ── segunda via, simulação, kardex e consulta de produtos ──
assert.equal(await chama('mge_nota_segunda_via', { nuNota: 1 }), null); await rec({ nuNota: 3 }, /não está entre/, EMP, 'mge_nota_segunda_via');
await rec({ chave: '3'.repeat(44) }, /não está entre/, EMP, 'mge_nota_segunda_via'); await rec({}, /informar/, EMP, 'mge_nota_segunda_via');
assert.equal(await chama('mge_boleto_segunda_via', { nuFin: 11 }), null); await rec({ nuFin: 13 }, /não está entre/, EMP, 'mge_boleto_segunda_via'); await rec({ nuNota: 3 }, /não está entre/, EMP, 'mge_boleto_segunda_via');
for (const nuNota of ['3.0', '3e0', '0x3', true, [3], '']) await rec({ nuNota, chave: '1'.repeat(44) }, /inteiro/, EMP, 'mge_nota_segunda_via');
await rec({ nuFin: '13.0', nuNota: 1 }, /inteiro/, EMP, 'mge_boleto_segunda_via'); await rec({ codEmp: '' }, /codEmp/, EMP, 'mge_kardex_gerar'); await rec({}, /codEmp/, EMP, 'mge_kardex_gerar');
assert.equal(await chama('mge_kardex_gerar', { codEmp: 1 }), null); await rec({ codEmp: 3 }, /empresa/, EMP, 'mge_kardex_gerar'); await rec({ codEmp: 1 }, /Kardex/, TOP, 'mge_kardex_gerar');
await rec({ codProd: 7 }, /estoque/, EMP, 'mge_consulta_produtos'); await rec({ cabecalho: { codEmp: 3 }, item: {} }, /empresa/, EMP, 'mge_simular_valores_nota');
console.log('central-aplicar: ok');
