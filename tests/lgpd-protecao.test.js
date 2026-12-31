// Máscara e bloqueio por empresa (core/protecao-dados.js). Só dados fictícios.
import assert from 'node:assert/strict';
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }; // ms de processador: máquina ocupada não conta
import { BLOQUEADO, MASK, maskText, medirTexto, regraDe } from '../core/lgpd-mask.js';
import { comProtecao, recusaDaProtecao, sqlRenomeiaPessoal } from '../core/protecao-dados.js';

// ── SQL que troca o nome do campo pessoal ──
const escapa = [
    'SELECT TELEFONE AS X FROM TGFPAR', 'SELECT TELEFONE X FROM TGFPAR', 'select p.telefone "contato" from TGFPAR p',
    "SELECT NOMEPARC || ' ' || TELEFONE FROM TGFPAR", 'SELECT A || TELEFONE FROM TGFPAR', 'SELECT MAX(TELEFONE) FROM TGFPAR', 'SELECT SUBSTR(CGC_CPF,1,11) DOC1 FROM TGFPAR',
    'SELECT X FROM (SELECT TELEFONE X FROM TGFPAR)', 'SELECT X FROM (SELECT Y X FROM (SELECT EMAIL Y FROM TGFPAR))',
    'SELECT NOMEPARC FROM TGFPAR UNION ALL SELECT TELEFONE FROM TGFPAR',
    'WITH T AS (SELECT TELEFONE X FROM TGFPAR) SELECT X FROM T', 'WITH T(X) AS (SELECT TELEFONE FROM TGFPAR) SELECT X FROM T',
    'SELECT X FROM (SELECT TELEFONE FROM TGFPAR) AS T(X)', 'SELECT (SELECT TELEFONE FROM TGFPAR WHERE CODPARC = 1) AS X FROM DUAL',
    'SELECT CODPARC, /* nada */ TELEFONE -- fim\n AS X FROM TGFPAR', 'SELECT DISTINCT TELEFONE AS X FROM TGFPAR', 'SELECT TOP 10 [TELEFONE] AS X FROM TGFPAR',
    'SELECT CASE WHEN 1=1 THEN EMAIL END FROM TGFPAR', 'SELECT NVL(TELEFONE, 0) FROM TGFPAR', "SELECT LISTAGG(EMAIL, ',') WITHIN GROUP (ORDER BY EMAIL) LISTA FROM TGFPAR",
    'SELECT T.X FROM TGFCAB C JOIN (SELECT CODPARC, TELEFONE X FROM TGFPAR) T ON T.CODPARC = C.CODPARC', '(SELECT TELEFONE X FROM TGFPAR)',
    'SELECT V FROM (SELECT TELEFONE, EMAIL FROM TGFPAR) UNPIVOT (V FOR C IN (TELEFONE, EMAIL))', 'SELECT T.V FROM TGFPAR CROSS APPLY (SELECT TELEFONE V) T',
    // texto, comentário e nome entre aspas não escondem o resto
    "SELECT NOMEPARC || ' -- ' || NOMECID LOCAL, TELEFONE CONTATO FROM VPAR", "SELECT '/*' A, TELEFONE X, '*/' B FROM TGFPAR", `SELECT CODPARC "Cod d'agua", TELEFONE "Fone d'agua" FROM TGFPAR`,
    "SELECT q'[it's -- ]' A, TELEFONE X FROM TGFPAR", 'SELECT P."TELEFONE" "X" FROM TGFPAR P', 'SELECT X = TELEFONE FROM TGFPAR', 'SELECT P . TELEFONE X FROM TGFPAR P',
    // colunas renomeadas pela tabela, pela união ou por remodelagem
    'SELECT A FROM (SELECT * FROM TGFCTT) T(A,B,C)', 'WITH T(A,B,C) AS (SELECT * FROM TGFCTT) SELECT B FROM T', 'SELECT NULL A, NULL B FROM DUAL UNION ALL SELECT * FROM TGFCTT',
    'SELECT V FROM TGFPAR P CROSS APPLY (VALUES (P.TELEFONE),(P.EMAIL)) C(V)', 'SELECT * FROM (SELECT CODPARC, TELEFONE FROM TGFPAR) PIVOT (MAX(TELEFONE) FOR CODPARC IN (1 A, 2 B))',
    'SELECT COLUMN_VALUE FROM TGFPAR P, TABLE(SYS.ODCIVARCHAR2LIST(P.TELEFONE))', '(SELECT NOMEPARC FROM A) UNION (SELECT TELEFONE FROM B)', 'SELECT CODPARC, NOMEPARC FROM A UNION SELECT CODPARC, EMAIL FROM B',
    'SELECT (SELECT * FROM (SELECT TELEFONE FROM TGFPAR)) V FROM DUAL', 'SELECT CASE WHEN CODPARC <> 0 THEN TELEFONE END CONTATO FROM TGFPAR',
];
for (const q of escapa) assert.equal(sqlRenomeiaPessoal(q), true, `devia recusar: ${q}`);
const passa = [
    'SELECT CODPARC, TELEFONE FROM TGFPAR', 'SELECT P.TELEFONE, P.EMAIL FROM TGFPAR P WHERE P.CGC_CPF = 1', 'SELECT * FROM TGFPAR', 'SELECT TELEFONE AS FONE FROM TGFPAR',
    'SELECT COUNT(DISTINCT EMAIL) QTD FROM TGFPAR', 'SELECT COUNT(TELEFONE) FROM TGFPAR', "SELECT NOMEPARC X FROM TGFPAR WHERE EMAIL LIKE '%a%'",
    'SELECT TELEFONE FROM (SELECT TELEFONE FROM TGFPAR)', 'SELECT * FROM (SELECT P.*, ROWNUM RN FROM TGFPAR P) WHERE RN < 10',
    'SELECT C.NUNOTA N FROM TGFCAB C WHERE C.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TELEFONE IS NOT NULL)', 'SELECT SUM(VLRNOTA) TOTAL FROM TGFCAB GROUP BY CODPARC',
    "SELECT 'TELEFONE' ROTULO, NUNOTA N FROM TGFCAB", '(SELECT MAX(NUNOTA) M FROM TGFCAB)', 'SELECT (SELECT NOMEPARC FROM TGFPAR WHERE CGC_CPF = 1) NOME FROM DUAL',
    'WITH T AS (SELECT CODPARC, TELEFONE FROM TGFPAR) SELECT CODPARC C, TELEFONE FROM T', 'SELECT NOMEPARC FROM A UNION SELECT NOMEPARC FROM B', '',
    'SELECT TELEFONE FROM A UNION SELECT NOMEPARC FROM B', 'SELECT CODPARC, EMAIL FROM TGFPAR UNION SELECT CODPARC, EMAIL FROM TGFCTT', "SELECT COUNT(DISTINCT NVL(TRIM(TELEFONE),'0')) N FROM TGFPAR",
    'SELECT SUM(CASE WHEN EMAIL IS NULL THEN 1 ELSE 0 END) SEMEMAIL FROM TGFPAR', "SELECT NVL(NOMEPARC,'x') N, ROW_NUMBER() OVER (ORDER BY SALARIO) RN FROM F",
    'SELECT CODEMP, SUM(VLRPIS) PIS, SUM(VLR_PIS) V FROM TGFDIN GROUP BY CODEMP', 'SELECT C.NUNOTA N FROM TGFCAB C JOIN TGFPAR P ON (P.CODPARC = C.CODPARC) JOIN F ON P.CGC_CPF = F.CPF', 'SELECT A.X N FROM A JOIN (SELECT CODPARC, TELEFONE FROM B) T USING (CODPARC)',
    'SELECT C.NUNOTA FROM TGFCAB C (NOLOCK) JOIN TGFPAR P (NOLOCK) ON P.CGC_CPF = C.CGC_CPF', 'SELECT C.NUNOTA FROM TGFCAB C WITH (NOLOCK, READPAST) JOIN TGFPAR P ON P.CGC_CPF = C.CGC_CPF',
    'WITH N(I) AS (SELECT 1 FROM DUAL) SELECT I FROM N', "SELECT NOMEPARC || ' -- ' || NOMECID LOCAL FROM VPAR",
];
for (const q of passa) assert.equal(sqlRenomeiaPessoal(q), false, `não devia recusar: ${q}`);

// ── recusas ──
const nada = { mascarar: false, bloquear: false }; const mask = { mascarar: true, bloquear: false }; const bloq = { mascarar: false, bloquear: true };
const q = (sql) => ['mge_dbexplorer_query', { sql }];
assert.equal(recusaDaProtecao(...q('SELECT TELEFONE X FROM TGFPAR'), nada), null, 'desligada não muda nada');
assert.match(recusaDaProtecao(...q('SELECT TELEFONE X FROM TGFPAR'), mask), /outro nome/);
for (const payload of [JSON.stringify({ requestBody: { sql: 'SELECT TELEFONE X FROM TGFPAR' } }), '<serviceRequest><requestBody><sql>SELECT TELEFONE X FROM TGFPAR</sql></requestBody></serviceRequest>', '<r><sql><![CDATA[SELECT TELEFONE X FROM TGFPAR]]></sql></r>', '<r><sql><![CDATA[SELECT CASE WHEN CODPARC <> 0 THEN TELEFONE END CONTATO FROM TGFPAR]]></sql></r>', '<r><sql>SELECT <![CDATA[TELEFONE X]]> FROM TGFPAR</sql></r>', '<r><sql>SELECT &#84;ELEFONE X FROM TGFPAR</sql></r>']) {
    assert.match(recusaDaProtecao('mge_generic_raw_service', { serviceName: 'DbExplorerSP.executeQuery', payload }, mask), /outro nome/, payload);
}
for (const [n, a] of [q('SELECT CODCID10 X FROM TFPOCO'), q('SELECT NOMEFUNC FROM TFPFUN WHERE CODSIND = 3'), ['mge_crud_find', { entityName: 'Funcionario', fields: ['NOMEFUNC', 'RACACOR'] }],
    ['mge_crud_resumir', { rootEntity: 'Funcionario', agruparPor: ['Sindicato.CODSIND'] }], ['mge_crud_find', { entityName: 'F', fields: ['A'], criterioFields: { PCD: 'S' } }]]) {
    assert.match(recusaDaProtecao(n, a, bloq), /sensível/); assert.equal(recusaDaProtecao(n, a, mask), null);
}
assert.match(recusaDaProtecao(...q("SELECT NOMEFUNC || ' -- ' || CODDEP LOCAL, CODCID10 MOTIVO FROM TFPOCO"), bloq), /CODCID10/);
for (const payload of ['{"fields":["NOMEFUNC","\\u0043ODCID10"]}', '{"criteria":{"expression":{"$":"this.CODCID10 = 1"}}}', '<r><field name="RACACOR"/></r>', '<r><expression>this.PCD = 1</expression></r>', '<r><fieldset list="NOMEFUNC,CODSIND"/></r>', '{"name":"SQL","value":"SELECT CODCID10 X FROM T"}', '{"SQL_X":"SELECT CODCID10 X FROM T"}']) assert.match(recusaDaProtecao('mge_generic_raw_service', { payload }, bloq), /sensível/, payload);
// valor procurado, empresa escolhida e memória não são campo
for (const [n, a] of [['sankhya_selecionar_cliente', { cliente: 'sindicato-rural' }], ['sankhya_memoria_lembrar', { texto: 'sindicato' }], ['mge_dmexe', { cliente: 'sindicato-rural', plsql: 'BEGIN NULL; END;' }],
    ['mge_crud_find', { entityName: 'Parceiro', fields: ['CODPARC'], criterioFields: { NOMEPARC: 'SINDICATO RURAL' } }], ['mge_crud_load_records', { rootEntity: 'Parceiro', parameters: [{ value: '%SINDICATO%', type: 'S' }] }], ['mge_generic_raw_service', { payload: '<r><parameter type="S">%SINDICATO%</parameter></r>' }], ['mge_generic_raw_service', { payload: '{"parameter":[{"$":"%SINDICATO%"}]}' }],
    ['mge_generic_raw_service', { payload: '{"NOMEPARC":{"$":"SINDICATO RURAL"}}' }], ['mge_generic_raw_service', { payload: '<r><DESCRPROD>LEITOR BIOMETRICO</DESCRPROD></r>' }]]) assert.equal(recusaDaProtecao(n, a, bloq), null, JSON.stringify(a));
assert.equal(recusaDaProtecao(...q("SELECT CODPARC FROM TGFPAR WHERE NOMEPARC LIKE '%SINDICATO%'"), bloq), null, 'valor procurado não é campo');
assert.equal(recusaDaProtecao('mge_crud_find', { entityName: 'Parceiro', fields: ['NOMECID', 'CODCID'] }, bloq), null, 'cidade não é CID');
assert.equal(recusaDaProtecao('mge_relatorio_gerar', { titulo: 'Afastamento do ponto', rootEntity: 'X' }, bloq), null);
assert.equal(recusaDaProtecao('mge_dd_criar_campo', { nomeCampo: 'AD_RACA' }, bloq), null, 'dicionário não é cadastro de pessoa');
for (const p of [mask, bloq]) assert.match(recusaDaProtecao(...q("SELECT DBMS_XMLGEN.GETXML('SELECT TELE'||'FONE X FROM TGFPAR') A FROM DUAL"), p), /dentro de um texto/);
// a máscara nunca é gravada por cima do dado, nem com a proteção já desligada
for (const m of [MASK, BLOQUEADO]) {
    for (const [n, a] of [['mge_generic_raw_service', { payload: `{"TELEFONE":{"$":"${m}"}}` }], ['mge_dmexe', { plsql: `BEGIN UPDATE TGFPAR SET EMAIL='${m}'; END;` }]]) assert.match(recusaDaProtecao(n, a, nada), /Nada foi enviado/);
}
for (const a of [{ titulo: MASK }, { payload: '{"T":"\\u005bprotegido]"}' }, { payload: '<r><T>[bloqueado]</T></r>' }, { payload: '{"OBS":"ligar em [protegido]"}' }, { payload: '<r><reg RACACOR="[bloqueado]"/></r>' }, { payload: "<r><reg RACACOR='[bloqueado]'/></r>" }, { plsql: "UPDATE T SET R=q'{[bloqueado]}'" }]) assert.match(recusaDaProtecao('mge_generic_raw_service', a, nada), /Nada foi enviado/, JSON.stringify(a));
assert.equal(recusaDaProtecao('mge_dd_criar_campo', { descricao: 'Situação [bloqueado]' }, nada), null, 'texto comum com a palavra');
assert.equal(recusaDaProtecao(...q(`SELECT 1 FROM DUAL WHERE 'x' = '${MASK}'`), nada), null, 'leitura não grava');

// ── resposta ──
const tudo = regraDe({ mascarar: true, bloquear: true });
const linha = JSON.parse(maskText(JSON.stringify({ fieldsMetadata: [{ name: 'NOMEFUNC' }, { name: 'TELEFONE' }, { name: 'CODCID10' }, { name: 'SALARIO' }], rows: [['ANA', '1132654321', 'F32', 5000], ['RUI', null, null, 0]] }), tudo)).rows;
assert.deepEqual(linha, [['ANA', MASK, BLOQUEADO, MASK], ['RUI', null, null, MASK]]);
const soBloq = maskText('<e><CGC_CPF>52998224725</CGC_CPF><RACACOR>2</RACACOR><OBS>a@b.com</OBS></e>', regraDe({ bloquear: true }));
assert.equal(soBloq, `<e><CGC_CPF>52998224725</CGC_CPF><RACACOR>${BLOQUEADO}</RACACOR><OBS>a@b.com</OBS></e>`, 'só o bloqueio não mascara o comum');
// serviço genérico: JSON posicional, XML dentro de JSON e XML como texto JSON
const pos = { entities: { metadata: { fields: { field: [{ name: 'CODPARC' }, { name: 'Parceiro_TELEFONE' }] } }, entity: [{ f0: { $: '1' }, f1: { $: '1132654321' } }] } };
const xml = '<r><metadata><fields><field name="CODPARC"/><field name="TELEFONE"/></fields></metadata><entity><f0>1</f0><f1>1132654321</f1></entity></r>';
for (const t of [JSON.stringify(pos), JSON.stringify({ data: xml }), JSON.stringify(xml), xml, JSON.stringify({ corpo: JSON.stringify(pos) })]) {
    const m = maskText(t, tudo); assert.ok(!m.includes('1132654321') && m.includes(MASK) && m.includes('CODPARC'), t);
}
assert.deepEqual(medirTexto(JSON.stringify([{ CODCID10: BLOQUEADO, TELEFONE: MASK, NOMEPARC: 'ANA' }])), { comuns: { NOME: 1 }, sensiveis: {} }, 'protegido não conta como entregue');
// imposto PIS não é o número do trabalhador
assert.deepEqual(JSON.parse(maskText(JSON.stringify({ fieldsMetadata: [{ name: 'PIS' }, { name: 'PIS' }, { name: 'VLR_PIS' }], rows: [[1650.5, '12056412547', 10]] }), tudo)).rows, [[1650.5, MASK, 10]]);
for (const n of ['PIS', 'PISFUNC', 'PIS_FUNC', 'PISNIT', 'AD_PISFUNC', 'NUMPIS', 'PISPASEP']) {
    for (const v of ['12056412540', 12056412540, '120.56412.54-0', '529.982.247-25', 1234567890]) for (const t of [JSON.stringify({ [n]: v }), `<e><${n}>${v}</${n}></e>`]) assert.ok(maskText(t).includes(MASK) && !maskText(t).includes(String(v)), t);
    if (n !== 'NUMPIS') for (const v of [1650.5, '1650,50', '1.234.567,89', '-10.5', 0]) assert.ok(!maskText(JSON.stringify({ [n]: v })).includes(MASK), `${n} ${v}`);
}
// mensagem de erro com JSON, inteiro ou cortado; número que é CPF; par nome/valor; aspas simples
for (const t of ['Erro ao executar x: {"registro":{"TELEFONE":"1132654321","SALARIO":5000}}', 'Erro: {"a":{"TELEFONE":{"$":"1132654321"},"b', '{"AD_DOC":52998224725}', '[{"name":"TELEFONE","value":"1132654321"}]', "<e TELEFONE='1132654321'/>", 'x {\\"TELEFONE\\":\\"1132654321\\"}']) {
    const m = maskText(t, tudo); assert.doesNotMatch(m, /1132654321|5000|52998224725/, t); assert.ok(m.includes(MASK));
}
for (const t of ['001234-2026', 'SOJA 10 2025-2026']) assert.equal(maskText(t, tudo), t, 'código não é telefone');
assert.equal(JSON.parse(maskText('{"a":"[1.0, 2]"}', tudo)).a, '[1.0, 2]', 'sem nada a esconder, volta igual');
// texto longo não trava o gateway
for (const [n, t] of Object.entries({ hex: 'A1'.repeat(300_000), arrobas: 'a@'.repeat(200_000), tags: '<a '.repeat(150_000), cdata: '<a><![CDATA['.repeat(50_000), campos: '<field '.repeat(80_000), espacos: `<TELEFONE>${' '.repeat(400_000)}x</TELEFONE>`, nome: `<${'CPF_'.repeat(120_000)}$>1</x>`, pares: '"a":"'.repeat(80_000), escapado: '\\"a\\":'.repeat(60_000), f0: `<field name="TELEFONE"/>${'<f0>'.repeat(60_000)}` })) {
    for (const x of [t, JSON.stringify({ x: t })]) { const i = cpu(); maskText(x, tudo); assert.ok(cpu() - i < 1500, `${n}: ${Math.round(cpu() - i)} ms`); }
}
{ const i = cpu(); sqlRenomeiaPessoal(`SELECT ${'('.repeat(3000)}TELEFONE${')'.repeat(3000)} X FROM T`); sqlRenomeiaPessoal(`SELECT ${'A '.repeat(40_000)}`); sqlRenomeiaPessoal(`${'(SELECT '.repeat(8000)}`); sqlRenomeiaPessoal(`SELECT ${'CPF_'.repeat(120_000)}$ FROM T`); sqlRenomeiaPessoal(`SELECT ${'CPF_'.repeat(24_000)}$ FROM T`); sqlRenomeiaPessoal(`SELECT ${'A B '.repeat(24_000)} FROM ${'A '.repeat(5)}`); sqlRenomeiaPessoal(`SELECT ${'"'.repeat(90_000)}`); recusaDaProtecao('mge_generic_raw_service', { payload: '<a '.repeat(100_000) }, bloq); recusaDaProtecao('mge_generic_raw_service', { payload: '<![CDATA['.repeat(30_000) }, bloq); assert.ok(cpu() - i < 1500, `SQL: ${Math.round(cpu() - i)} ms`); }

// nomes reais da folha, dos parceiros e das empresas (dicionário padrão do Sankhya)
import { isPersonalField, isSensitiveField } from '../core/lgpd-mask.js';
for (const n of ['SALBASE', 'SALBASEANT', 'SALBRUTO', 'SALLIQ', 'SALNOVO', 'SAL', 'VLRSALARIO', 'VLRSALBASE', 'MAIORSALARIO', 'RENDAMENSAL', 'PENSAOSALLIQUIDO', 'CGCCPF', 'NOVOCPF', 'NROCNH', 'NRREGCNH', 'NRCTPS', 'SERIECTPS', 'NROPASSAPORTE', 'IDENTIDADE', 'DTNASCTO', 'DTNASCRESP', 'NMMAENASCIMENTO', 'CEPENTREGA', 'CEPLOCTRAB', 'AD_WHATSAPP', 'Funcionario.SALBASE'])
    assert.ok(isPersonalField(n), n);
for (const n of ['RACAFUNCIONARIO', 'RACAETNIA', 'SITSIND', 'CODSIND', 'CONTRIBSIND', 'VLRCONTRIBSIND', 'CNPJSINDTRAB', 'CAUSAAFAST', 'CODAFAST', 'DTINIAFAST', 'CODEXAME', 'DESCREXAME', 'TIPDEFICIENCIA', 'QTDAFASTMATERNIDADE', 'INFBIOMDIG', 'IDENTIDADEGENERO', 'TIPACIDENTE'])
    assert.ok(isSensitiveField(n), n);
// parecidos que são do dia a dia e precisam continuar aparecendo
for (const n of ['SALDO', 'SALDOANT', 'SALDOBCO', 'SALDODISP', 'VLRSALDO', 'FGTSSALDO', 'QTDSALDO', 'DHALTERACAO', 'OPERACAO', 'GERACAO', 'CODCID', 'NOMECID', 'CODCTABCO', 'IDENTIFICACAO', 'NUNOTA', 'CODPARC', 'DESCRPROD', 'VLRNOTA', 'CODTIPOPER', 'TITULO', 'ACESSOPDVSANG', 'LIMCREDMENSAL', 'SALA', 'SALVAR'])
    assert.ok(!isPersonalField(n) && !isSensitiveField(n), n);

// ── envoltório: troca de empresa no meio usa a proteção mais forte; recusa do gateway passa intacta ──
const recusas = new WeakSet(); const recusar = (t) => { const r = { isError: true, content: [{ type: 'text', text: t }] }; recusas.add(r); return r; };
const ctx = (security, canal = false) => ({ currentFeatures: () => ({ security }), maskOn: () => canal });
const res = () => ({ content: [{ type: 'text', text: '{"TELEFONE":"1132654321","RACACOR":2}' }], structuredContent: { TELEFONE: '1132654321' } });
const chama = (c, name = 'mge_crud_find', fn = async () => res()) => comProtecao(c, { params: { name, arguments: {} } }, fn, recusar, recusas);
assert.deepEqual(await chama(ctx({})), res(), 'desligada: resposta idêntica');
const r1 = await chama(ctx({ mascararDados: true, bloquearSensiveis: true })); assert.deepEqual(JSON.parse(r1.content[0].text), { TELEFONE: MASK, RACACOR: BLOQUEADO }); assert.equal(r1.structuredContent, undefined);
assert.deepEqual(JSON.parse((await chama(ctx({}, true))).content[0].text), { TELEFONE: MASK, RACACOR: 2 }, 'WhatsApp mascara sempre');
for (const [de, para] of [[{ mascararDados: true }, {}], [{}, { mascararDados: true }]]) { let s = de; const r = await chama({ currentFeatures: () => ({ security: s }), maskOn: () => false }, 'mge_crud_find', async () => { s = para; return res(); }); assert.ok(!r.content[0].text.includes('1132654321')); }
assert.deepEqual(await chama(ctx({ mascararDados: true }), 'mge_modulo_ler_classe'), res(), 'código-fonte não é alterado');
assert.ok(!(await chama(ctx({ mascararDados: true }), 'mge_ferramenta_nova')).content[0].text.includes('1132654321'), 'ferramenta nova nasce protegida');
// serviço genérico que responde só por posição: vale a lista pedida; sem lista, nada passa
const generico = async (payload, linha) => (await comProtecao(ctx({ mascararDados: true, bloquearSensiveis: true }), { params: { name: 'mge_generic_raw_service', arguments: { serviceName: 'DatasetSP.loadRecords', payload: JSON.stringify(payload) } } }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ responseBody: { result: [linha] } }) }] }), recusar, recusas)).content[0].text;
assert.deepEqual(JSON.parse(await generico({ requestBody: { fields: ['CODPARC', 'TELEFONE', 'AD_RUA', 'SALARIO'] } }, ['1', '1132654321', 'RUA', '5000'])).responseBody.result, [['1', MASK, 'RUA', MASK]]);
assert.deepEqual(JSON.parse(await generico({}, ['1', '1132654321'])).responseBody.result, [[MASK, MASK]]);
const rec = recusar('telefone 11987650000'); assert.equal(await chama(ctx({ mascararDados: true }), 'mge_crud_find', async () => rec), rec);
console.log('lgpd-protecao: ok');
