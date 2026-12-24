// Central de Certificações (#161): cálculo (as duas variantes, com o SQL gerado executado de verdade no
// SQLite), leitor de regras, ferramenta e observação.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MAPA_CADASTRO, MAPA_PAINEL, colunasDaTabela, filtroDaTabela, normalizar, tabelasFiltradas, varianteDaVersao } from '../core/central-certificacao.js';
import { criarFonteCertificacao } from '../core/central-certificacao-source.js';
import { observarCentral, observavel } from '../core/central-certificacao-observar.js';

// a ferramenta carrega a configuração do ERP: credenciais fictícias antes do import
const dir = mkdtempSync(path.join(tmpdir(), 'central-certificacao-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });
const { regrasDoUsuario } = await import('../tools/certificacao.js');

for (const [v, e] of [['4.14', 'antiga'], ['4.14b300', 'antiga'], ['4.9b1', 'antiga'], ['4.35b448', 'nova'], ['4.36b145', 'nova'], ['4.20b1', null], ['4.37', null], ['4.140', null], ['5.1', null], ['1.0', null], ['', null], [null, null]]) {
    assert.equal(varianteDaVersao(v), e, String(v));
}
assert.equal(normalizar(' Conta Bancária '), 'CONTA BANCARIA');
assert.deepEqual(colunasDaTabela('tgfite', 'sql'), [['Empresa', 'CODEMP'], ['Local', 'CODLOCALORIG']]);
assert.deepEqual(colunasDaTabela('CONSTRUCTOR', 'sql'), []); assert.deepEqual(colunasDaTabela('constructor', 'cadastro'), []);
for (const m of [MAPA_CADASTRO, MAPA_PAINEL]) for (const [t, cs] of Object.entries(m)) for (const [, c] of cs) assert.match(`${t}.${c}`, /^[A-Z0-9_]+\.[A-Z0-9_]+$/);

// ── o SQL gerado, executado ──
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE TGFITR (CODREGRA INT, CODINSTPRINC INT, CODINSTPRINCFIN INT, CODINSTSECINI INT, CODINSTSECFIN INT, ATIVO TEXT);
CREATE TABLE TGFCAB (NUNOTA INT, CODEMP INT, CODCENCUS INT, CODNAT INT, CODPROJ INT, CODPARC INT, CODTIPOPER INT);
CREATE TABLE TSIEMP (CODEMP INT);
INSERT INTO TSIEMP VALUES (0),(1),(2),(3),(9);
INSERT INTO TGFCAB VALUES (1,1,100,10,0,5,900),(2,2,100,10,0,5,900),(3,3,200,10,0,5,900),(4,NULL,100,10,0,5,900),(5,0,100,10,0,5,900),(6,1,200,10,0,5,NULL),(7,1,100,10,0,5,901);
INSERT INTO TGFITR VALUES (1,1,2,NULL,NULL,'S'),(2,3,3,NULL,NULL,'S'),(3,1,1,NULL,NULL,'S'),(3,3,3,NULL,NULL,'N'),(4,900,900,NULL,NULL,'S'),(5,1,1,100,150,'S'),(6,100,100,NULL,NULL,'S'),(7,2,2,NULL,NULL,'S'),(7,3,3,NULL,NULL,'N');`);
const regra = (codRegra, tipo, instPrinc, extra = {}) => ({ codRegra, tipo, instPrinc, instSec: null, ativo: true, filtrar: true, itensAtivos: 1, ...extra });
const ver = (tabela, chave, regras, o) => {
    const f = filtroDaTabela(tabela, regras, { alias: 'T', modo: 'cadastro', variante: 'nova', ...o });
    return db.prepare(`SELECT ${chave} K FROM ${tabela} T ${f ? `WHERE ${f}` : ''} ORDER BY 1`).all().map((r) => r.K);
};
const TUDO = [1, 2, 3, 4, 5, 6, 7];
const empP = regra(1, 'P', 'Empresa'), empR = regra(2, 'R', 'Empresa');
for (const variante of ['antiga', 'nova']) {
    const cab = (rs, o) => ver('TGFCAB', 'NUNOTA', rs, { variante, ...o });
    assert.deepEqual(cab([]), TUDO, 'sem regra: nada muda');
    assert.deepEqual(cab([empP]), [1, 2, 6, 7], 'permitido: só o intervalo; vazio some');
    assert.deepEqual(cab([empP], { visualizaNulo: true }), [1, 2, 4, 5, 6, 7], 'VISREGCOLNULA mostra o vazio');
    assert.deepEqual(cab([empR]), [1, 2, 4, 5, 6, 7], 'proibido: o resto, com vazio');
    assert.deepEqual(cab([empP, regra(6, 'P', 'CENTRO DE RESULTADO')]), [1, 2, 7], 'várias regras somam com AND; nome sem diferenciar maiúsculas');
    assert.deepEqual(cab([empP, regra(3, 'P', 'Empresa')]), [1, 6, 7], 'duas regras da mesma instância também somam');
    for (const x of [{ ativo: false }, { filtrar: false }, { itensAtivos: 0 }]) assert.deepEqual(cab([regra(1, 'P', 'Empresa', x)]), TUDO, JSON.stringify(x));
    // SQL livre segue o painel: vazio passa em coluna comum e não passa na chave da tabela
    assert.deepEqual(cab([empP], { modo: 'sql' }), [1, 2, 4, 5, 6, 7]);
    assert.deepEqual(ver('TSIEMP', 'CODEMP', [empP], { variante, modo: 'sql' }), [1, 2]);
    assert.deepEqual(ver('TSIEMP', 'CODEMP', [empR], { variante, modo: 'sql' }), [0, 1, 2, 9]);
}
// diferenças entre as variantes
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [regra(3, 'P', 'Empresa')], { variante: 'antiga' }), [1, 3, 6, 7], '4.14: item inativo ainda vale');
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [regra(3, 'P', 'Empresa')], { variante: 'nova' }), [1, 6, 7]);
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [regra(7, 'R', 'Empresa')], { variante: 'antiga' }), [1, 4, 5, 6, 7]);
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [regra(7, 'R', 'Empresa')], { variante: 'nova' }), [1, 3, 4, 5, 6, 7]);
const top = regra(4, 'P', 'TOP');
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [top], { variante: 'antiga' }), [1, 2, 3, 4, 5]);
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [top], { variante: 'nova' }), [1, 2, 3, 4, 5, 6], '4.35: TOP vazia passa');
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [top], { variante: 'nova', composta: true }), [1, 2, 3, 4, 5], 'cálculo composto não tem a exceção');
const dupla = regra(5, 'P', 'Empresa', { instSec: 'Centro de Resultado' });
for (const o of [{ variante: 'antiga', composta: true }, { variante: 'nova' }, { variante: 'nova', composta: true, modo: 'sql' }]) assert.deepEqual(ver('TGFCAB', 'NUNOTA', [dupla], o), TUDO, JSON.stringify(o));
assert.deepEqual(ver('TGFCAB', 'NUNOTA', [dupla], { variante: 'nova', composta: true }), [1, 7]);
assert.deepEqual(ver('TSIEMP', 'CODEMP', [dupla], { composta: true }), [0, 1, 2, 3, 9], 'só notas, financeiro e liberações');
assert.throws(() => filtroDaTabela('TGFCAB', [empP], { modo: 'sql', variante: null, alias: 'T' }), /não confirmada/);
assert.throws(() => filtroDaTabela('TGFCAB', [empP], { modo: 'sql', variante: 'nova', alias: 'T; DROP' }), /apelido/);
assert.throws(() => filtroDaTabela('TGFCAB', [{ ...empP, codRegra: '1 OR 1=1' }], { modo: 'sql', variante: 'nova', alias: 'T' }), /inválido/);
assert.deepEqual(tabelasFiltradas(['TGFCAB', 'TGFVAR', 'TGFCAB'], [empP, dupla], { modo: 'sql', variante: 'nova' }), [{ tabela: 'TGFCAB', instancias: ['Empresa'] }]);

// ── leitor ──
let versao = '4.36b145', falha = false, sqls = [], agora = 0;
const linhasRegra = [{ CODREGRA: 1, DESCRREGRA: 'Só matriz', TIPO: 'P', INSTPRINC: 'Empresa', INSTSEC: '', ATIVO: 'S', FILTRAR: 'S', ITENSATIVOS: 1 },
    { CODREGRA: '5', DESCRREGRA: 'Emp x CR', TIPO: 'P', INSTPRINC: 'Empresa', INSTSEC: 'Centro de Resultado', ATIVO: 'S', FILTRAR: 'N', ITENSATIVOS: '1' }];
const sel = async (sql) => {
    sqls.push(sql); assert.match(sql, /^SELECT /);
    if (falha) throw new Error('fora do ar');
    if (/FROM TSIPAR/.test(sql)) return versao ? [{ CHAVE: 'SANWCOREVER', LOGICO: null, TEXTO: versao }] : [];
    if (/FROM TGFCER/.test(sql)) return /CHAVE = 7 /.test(sql) ? linhasRegra : [];
    if (/FROM TGFITR/.test(sql)) return [{ CODREGRA: 1, SEQUENCIA: 1, CODINSTPRINC: 1, CODINSTPRINCFIN: 2, ATIVO: 'S' }];
    throw new Error(`SQL inesperado: ${sql}`);
};
const fonte = criarFonteCertificacao(sel, { agora: () => agora });
assert.equal((await fonte.regras(7)).length, 2); await fonte.regras(7); assert.equal(sqls.length, 1, 'cache');
agora = 61_000; await fonte.regras(7); assert.equal(sqls.length, 2, 'cache vence');
for (const x of [-1, 1.5, '7', null]) assert.throws(() => fonte.regras(x), /inválido/);
assert.deepEqual(await fonte.parametros(), { versao: '4.36b145', variante: 'nova', composta: false, visualizaNulo: false });

// ── ferramenta ──
let r = await regrasDoUsuario({ codUsu: 7, tabela: 'TGFCAB' }, sel);
assert.deepEqual(r.regras.map((x) => [x.codRegra, x.escondeLinhas, x.itens.length]), [[1, true, 1], [5, false, 0]]);
assert.match(r.filtro.filtroConsulta, /T\.CODEMP BETWEEN/); assert.match(r.aviso, /só aplicam estas regras/);
assert.equal((await regrasDoUsuario({ codUsu: 7, tabela: 'TGFVAR' }, sel)).filtro.coberta, false);
versao = '4.20b1'; r = await regrasDoUsuario({ codUsu: 7, tabela: 'TGFCAB' }, sel);
assert.match(r.filtro.observacao, /versão do ERP não confirmada/); assert.equal(r.filtro.filtroConsulta, undefined);
assert.equal((await regrasDoUsuario({ codUsu: 8 }, sel)).totalRegras, 0);

// ── observação ──
assert.ok(observavel('mge_crud_find')); assert.ok(!observavel('mge_guia')); assert.ok(!observavel('toString'));
const ents = { CabecalhoNota: 'TGFCAB', Parceiro: 'TGFPAR' };
const obs = async (args, o = {}) => {
    const x = await observarCentral({ name: o.name ?? 'mge_dbexplorer_query', args, codUsu: () => (o.codUsu === undefined ? 7 : o.codUsu), fonte: criarFonteCertificacao(o.sel ?? sel), tabelaDaEntidade: async (e) => ents[e] ?? null, limiteMs: o.limiteMs });
    assert.ok(Number.isInteger(x.ms)); delete x.ms; return x;
};
versao = '4.36b145';
const sql = { sql: 'SELECT C.NUNOTA FROM TGFCAB C JOIN TGFVAR V ON V.NUNOTA = C.NUNOTA' };
const filtraria = { status: 'filtraria', codUsu: 7, versao: '4.36b145', tabelas: [{ tabela: 'TGFCAB', instancias: ['Empresa'] }] };
assert.deepEqual(await obs(sql), filtraria);
assert.deepEqual(await obs({ rootEntity: 'CabecalhoNota', fields: ['NUNOTA'] }, { name: 'mge_crud_load_records' }), filtraria);
assert.deepEqual(await obs({ rootEntity: 'Parceiro', fields: ['CODPARC'], criteriaExpression: 'this.CODPARC IN (SELECT CODPARC FROM TGFCAB)' }, { name: 'mge_crud_load_records' }), filtraria, 'subconsulta entra');
assert.deepEqual(await obs({ sql: 'SELECT 1 FROM TGFVAR' }), { status: 'sem-regra', codUsu: 7, versao: '4.36b145' });
sqls = []; assert.deepEqual(await obs(sql, { codUsu: 0 }), { status: 'sem-regra', codUsu: 0 }); assert.equal(sqls.length, 0, 'SUP não consulta');
assert.deepEqual(await obs(sql, { codUsu: 8 }), { status: 'sem-regra', codUsu: 8 }); assert.equal(sqls.length, 1, 'sem regra: uma leitura só');
assert.equal((await obs(sql, { codUsu: null })).motivo, 'sem-usuario-confirmado');
assert.equal((await obs({ sql: 'SELECT * FROM TABLE(F())' })).motivo, 'sql-nao-interpretado');
assert.equal((await obs({ rootEntity: 'Nada' }, { name: 'mge_crud_load_records' })).motivo, 'entidade-nao-encontrada');
versao = null; assert.equal((await obs(sql)).motivo, 'versao-nao-confirmada'); versao = '4.36b145';
falha = true; assert.deepEqual(await obs(sql), { status: 'nao-conferido', motivo: 'falha-na-leitura' }); falha = false;
assert.equal((await obs(sql, { sel: () => new Promise(() => {}), limiteMs: 30 })).motivo, 'tempo-esgotado');
console.log('central-certificacao: ok');
