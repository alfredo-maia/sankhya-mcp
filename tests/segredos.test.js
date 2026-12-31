// Senha, token e chave do ERP escondidos, salvo na empresa que desligou (core/segredos.js). Só dados fictícios.
import assert from 'node:assert/strict';
import { MASK } from '../core/lgpd-mask.js';
import { comProtecao, recusaDaProtecao } from '../core/protecao-dados.js';
import { isSecretField } from '../core/segredos.js';
import { checkChannel } from '../core/channel-guard.js';
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }; // ms de processador: máquina ocupada não conta

const V = 'valor-ficticio-9';
const recusas = new WeakSet();
const recusar = (t) => { const r = { isError: true, content: [{ type: 'text', text: t }] }; recusas.add(r); return r; };
const pede = (name, args, resposta, security = {}) => comProtecao({ currentFeatures: () => ({ security }), maskOn: () => false }, { params: { name, arguments: args } }, async () => resposta, recusar, recusas);
const texto = (t) => ({ content: [{ type: 'text', text: t }] });
const chama = async (name, args, t, security) => (await pede(name, args, texto(t), security)).content[0].text;
const linhas = (nomes, ...rows) => JSON.stringify({ fieldsMetadata: nomes.map((name) => ({ name })), rows });
const sql = async (q, nomes, ...rows) => { const t = await chama('mge_dbexplorer_query', { sql: q }, linhas(nomes, ...rows)); return t.startsWith('RECUSADO') ? t : JSON.parse(t).rows; };

// nomes do dicionário
for (const n of ['SENHA', 'SENHASMTP', 'SENHANFSE', 'SENHAECONECT', 'SENHAACESSO', 'SENHAANTIGA', 'SENHAECT', 'SENHA_AUTENTIC', 'TIMSENHASITE', 'HASHSENHA', 'INTERNO', 'Usuario.INTERNO', 'Usuario_INTERNO', 'Usuario_AD001_INTERNO', 'INFRECSEN', 'PASSWORD', 'PASSWORD_', 'PASSW', 'PWD_', 'PWD_CENTRALCXPOSTAL', 'FIREBIRD_PASS', 'API_SECRET', 'CLIENT_SECRET', 'CLIENTSECRETITAU', 'SENCLIPIX', 'CONSUMERSECRET', 'REGSECRET', 'TOKEN', 'TOKENNFSE', 'TOKENNFCE', 'TOKENAPI', 'IDTOKENH', 'ACCESSTOKEN', 'ACCESSTOKENV2', 'REFRESHTOKEN', 'ACCOUNTTOKEN', 'TOKENFIREBASE', 'APIKEY', 'API_KEY', 'API_KEY_PROD', 'APIKEYPIXCHECKOUT', 'GEMINIAPIKEY', 'CHAVEAPI', 'CHAVEAPIPIX', 'CHAVEPRIV', 'CERTIFICADO', 'CERTIFICADOPIX', 'DADOSCERTIFICADO', 'PWCERTIFICADO', 'PJBCRED'])
    assert.ok(isSecretField(n), n);
for (const n of ['DTULTIMASENHA', 'SENHANUNCAEXPIRA', 'PERMITEALTSENHANOAPP', 'DHTOKEN', 'DHCRIATOKEN', 'DHEXPIRATOKEN', 'SEQTOKENNFCE', 'URLGETACCESSTOKEN', 'TOKEN_COUNT', 'TOKENS', 'tokenExpiresInMs', 'tokenHeader', 'CHANGEPASS', 'CHAVEACESSO', 'CHAVENFE', 'CHAVE', 'CLIENTID', 'ID_INTERNO', 'USO_INTERNO', 'PRODINTERNO', 'VLRLIQINTERNO', 'DESENHO', 'DESENHA', 'RESENHA', 'SECRETARIA', 'CODPARCSECRECEST', 'AD_CREDENCIAMENTO', 'UTILCENTRCERTIFIC', 'IGNORACERTIFICADO', 'NOMEUSU', 'PASSAPORTE', 'COMPASSO', 'KEYPATHITAU', 'NUNOTA', ''])
    assert.ok(!isSecretField(n), n);

// todas as opções desligadas: SQL, JSON, XML, posição e cópia estruturada
assert.deepEqual(await sql('SELECT * FROM TSIUSU', ['CODUSU', 'NOMEUSU', 'INTERNO', 'SENHASMTP', 'EMAIL'], [7, 'TESTE', V, V, 'a@b.co'], [8, 'OUTRO', null, '', '']), [[7, 'TESTE', MASK, MASK, 'a@b.co'], [8, 'OUTRO', null, '', '']]);
for (const [t, q] of [['<CODEMP>1</CODEMP><SENHANFSE>' + V + '</SENHANFSE>', 'mge_crud_load_records'], [`<entidade><field name="NOMEUSU"/><field name="INTERNO"/><f0>TESTE</f0><f1><![CDATA[${V}]]></f1></entidade>`, 'mge_crud_find'], [`<conexao usuario="x" password="${V}"/>`, 'mge_gadget_download_xml'],
    [JSON.stringify({ responseBody: { entities: { metadata: { fields: { field: [{ name: 'NOMEUSU' }, { name: 'INTERNO' }] } }, entity: { f0: { $: 'TESTE' }, f1: { $: V } } } } }), 'mge_crud_find'], [JSON.stringify({ linhas: [{ 'Usuario.INTERNO': V }] }), 'mge_crud_load_records'], [JSON.stringify({ name: 'SENHA', value: V }), 'mge_ferramenta_nova']])
    { const r = await chama(q, { entityName: 'Usuario' }, t); assert.ok(!r.includes(V) && r.includes(MASK), t); }
assert.deepEqual(JSON.parse(await chama('mge_generic_raw_service', { payload: '{"fields":["CODUSU","INTERNO"]}' }, JSON.stringify({ result: [['7', V]] }))).result, [['7', MASK]]);
{ const r = await pede('mge_crud_find', {}, { ...texto(`{"SENHA":"${V}"}`), structuredContent: { SENHA: V } }); assert.ok(!JSON.stringify(r).includes(V)); }
for (const s of [{ mascararDados: true }, { bloquearSensiveis: true }]) assert.ok(!(await chama('mge_crud_find', {}, `{"SENHA":"${V}"}`, s)).includes(V));

// só `false` desliga; sem empresa, sem a opção ou com outro valor, protege. No WhatsApp não desliga
for (const s of [{}, null, undefined, { protegerSegredos: true }, { protegerSegredos: null }, { protegerSegredos: 'false' }, { protegerSegredos: 0 }]) assert.ok(!(await chama('mge_crud_find', {}, `{"SENHA":"${V}"}`, s)).includes(V), JSON.stringify(s));
{
    const OFF = { protegerSegredos: false }; const r = texto(`{"SENHA":"${V}","EMAIL":"a@b.co"}`);
    assert.equal(await pede('mge_crud_find', {}, r, OFF), r, 'desligada: a mesma resposta');
    // a máscara de dados pessoais continua valendo sozinha
    assert.deepEqual(JSON.parse(await chama('mge_crud_find', {}, r.content[0].text, { ...OFF, mascararDados: true })), { SENHA: V, EMAIL: MASK });
    assert.deepEqual(JSON.parse(await chama('mge_dbexplorer_query', { sql: 'SELECT CHAVE, TEXTO FROM TSIPAR' }, linhas(['CHAVE', 'TEXTO'], ['FTPSENHA', V]), { ...OFF, mascararDados: true })).rows, [['FTPSENHA', V]]);
    const zap = (sec) => comProtecao({ currentFeatures: () => ({ security: sec }), maskOn: () => true }, { params: { name: 'mge_crud_find', arguments: {} } }, async () => r, recusar, recusas);
    assert.ok(!(await zap(OFF)).content[0].text.includes(V), 'WhatsApp');
    // empresa trocada no meio da chamada: vale a mais forte
    for (const ordem of [[OFF, {}], [{}, OFF]]) { let i = 0; const t = await comProtecao({ currentFeatures: () => ({ security: ordem[Math.min(i++, 1)] }), maskOn: () => false }, { params: { name: 'mge_crud_find', arguments: {} } }, async () => r, recusar, recusas); assert.ok(!t.content[0].text.includes(V)); }
}

// nada a esconder: a mesma resposta, sem mexer em formato, imagem ou número grande
for (const t of ['{"a":1.0,"TELEFONE":"1132654321"}', '{"DTULTIMASENHA":"01/01/2026","n":12345678901234567890}', '<CHAVENFE>3526</CHAVENFE>', '{"TEM_SENHA":"S","CERTIFICADO":"ISO 9001","SENHANUNCAEXPIRA":"N"}', 'texto: troque a senha']) {
    const r = { ...texto(t), structuredContent: { a: 1 } }; assert.equal(await pede('mge_crud_find', {}, r), r, t);
}
{ const img = { type: 'image', data: 'AA', mimeType: 'image/png' }; const r = await pede('mge_x', {}, { content: [{ type: 'text', text: `{"SENHA":"${V}"}` }, img] }); assert.deepEqual(r.content[1], img); }
{ const r = texto(`{"SENHA":"${V}"}`); assert.equal(await pede('mge_modulo_ler_classe', {}, r), r, 'código-fonte não é alterado'); }

// trocar o nome é recusado
for (const q of ['SELECT INTERNO AS X FROM TSIUSU', 'SELECT INTERNO X FROM TSIUSU', 'SELECT U."INTERNO" X FROM TSIUSU U', "SELECT NOMEUSU || INTERNO NOME FROM TSIUSU", 'SELECT SUBSTR(SENHASMTP,1,3) P FROM TSIUSU', 'SELECT (SELECT INTERNO FROM TSIUSU WHERE CODUSU=1) X FROM DUAL', 'SELECT X FROM (SELECT INTERNO X FROM TSIUSU)', 'WITH A AS (SELECT INTERNO X FROM TSIUSU) SELECT X FROM A', "SELECT 'A' N FROM DUAL UNION SELECT SENHA FROM TSISMTP", 'SELECT A.* FROM TGFPRO A UNION ALL SELECT * FROM TSIUSU', 'SELECT B FROM (SELECT * FROM TSIUSU) T(A, B)', 'SELECT * FROM TSIUSU UNPIVOT (V FOR C IN (INTERNO))', 'SELECT TEXTO AS X FROM TSIPAR'])
    assert.match(await sql(q, ['X'], [V]), /^RECUSADO.*senha/s, q);
assert.match(await sql("SELECT DBMS_XMLGEN.GETXML('SELECT INTER'||'NO X FROM TSIUSU') A FROM DUAL", ['A'], [V]), /^RECUSADO/);
assert.match(await chama('mge_generic_raw_service', { payload: '{"sql":"SELECT INTERNO X FROM TSIUSU"}' }, V), /^RECUSADO/);
for (const a of [{ agruparPor: ['Usuario.INTERNO'] }, { agruparPor: 'CODUSU,SENHA' }, { empilharPor: 'TOKEN' }, { somar: ['SENHA'] }]) assert.match(await chama('mge_relatorio_gerar', { titulo: 'T', rootEntity: 'Usuario', ...a }, V), /^RECUSADO/);
// e o uso legítimo passa
for (const q of ['SELECT CODUSU, NOMEUSU FROM TSIUSU', 'SELECT * FROM TSIUSU', "SELECT CASE WHEN SENHASMTP IS NULL THEN 'N' ELSE 'S' END TEM_SENHA FROM TSIUSU", 'SELECT COUNT(INTERNO) QTD, COUNT(*) T FROM TSIUSU', 'SELECT COUNT(*) A FROM TSIUSU UNION ALL SELECT COUNT(*) FROM TGFEMP', 'SELECT CODPARC X FROM TGFPAR', 'SELECT * FROM TGFPRO UNION ALL SELECT * FROM TGFPRO', 'SELECT TELEFONE AS X FROM TGFPAR', 'SELECT CHAVENFE AS CHAVE FROM TGFCAB', "SELECT DBMS_XMLGEN.GETXML('SELECT 1 FROM TGFPRO') A FROM DUAL", 'SELECT C.NUNOTA N, U.NOMEUSU V FROM TGFCAB C JOIN TSIUSU U ON U.CODUSU = C.CODUSU'])
    assert.equal(recusaDaProtecao('mge_dbexplorer_query', { sql: q }, {}), null, q);
assert.equal(recusaDaProtecao('mge_relatorio_gerar', { titulo: 'Troca de senha', agruparPor: ['CODUSU', 'DTNEG:mes'], somar: ['VLRNOTA'] }, {}), null);

// parâmetros do sistema
const P = ['CHAVE', 'TEXTO'];
assert.deepEqual(await sql('SELECT CHAVE, TEXTO FROM TSIPAR', P, ['FTPROISENHA', V], ['PASSBDMOB', V], ['SINTAUX', V], ['APIKEYGOOGLE', V], ['PRECALLSERV', 'br.com.X'], ['TOPSWARRANT', '1,2']), [['FTPROISENHA', MASK], ['PASSBDMOB', MASK], ['SINTAUX', MASK], ['APIKEYGOOGLE', MASK], ['PRECALLSERV', 'br.com.X'], ['TOPSWARRANT', '1,2']]);
assert.deepEqual(await sql("SELECT TEXTO FROM TSIPAR WHERE CHAVE = 'FTPROISENHA'", ['TEXTO'], [V]), [[MASK]]);
assert.deepEqual(await sql("SELECT TEXTO FROM TSIPAR WHERE DESCRICAO LIKE '%FTP%'", ['TEXTO'], [V]), [[MASK]]);
assert.deepEqual(await sql("SELECT TEXTO FROM TSIPAR WHERE CHAVE = 'PRECALLSERV'", ['TEXTO'], ['br.com.X']), [['br.com.X']]);
assert.deepEqual(await sql('SELECT CHAVE, TEXTO FROM TGFXYZ', P, ['A', 'livre']), [['A', 'livre']], 'TEXTO de outra tabela');
const X = `<ParametroSistema><CHAVE>FTPROISENHA</CHAVE><TEXTO>${V}</TEXTO></ParametroSistema>`;
assert.ok(!(await chama('mge_pref_ler', { chaves: ['FTPROISENHA'] }, X)).includes(V));
assert.ok((await chama('mge_pref_ler', { chaves: ['PRECALLSERV'] }, '<TEXTO>br.com.X</TEXTO>')).includes('br.com.X'));
assert.ok((await chama('mge_pref_ler', {}, '<TEXTO>br.com.X</TEXTO>')).includes('br.com.X'));
assert.ok(!(await chama('mge_crud_load_records', { rootEntity: 'ParametroSistema', fields: ['CHAVE', 'TEXTO'] }, X)).includes(V), 'CHAVE na lista de campos não é filtro');
assert.ok((await chama('mge_crud_find', { entityName: 'ParametroSistema', criterioFields: { CHAVE: 'PRECALLSERV' } }, '<TEXTO>br.com.X</TEXTO>')).includes('br.com.X'));

// ── falhas da primeira revisão ──
// INTERNO em qualquer caixa e com período
for (const n of ['Interno', 'iNTERNO', 'INTERNO:ano', 'u.Interno', 'SENHA:mes']) assert.ok(isSecretField(n), n);
assert.ok(!isSecretField('TOKEN USB') && !isSecretField('TAMSENHA') && !isSecretField('TOKENTYPE') && !isSecretField('TOKENIZADO'));
for (const q of ['SELECT Interno X FROM TSIUSU', 'SELECT INTERNO AS CERTIFICADO FROM TSIUSU', 'SELECT CERTIFICADO FROM TFPCERT UNION SELECT SENHA FROM TSISMTP', "SELECT DBMS_XMLGEN.GETXML('SELECT INTER'||'NO X FROM TSI'||'USU') X FROM DUAL"]) assert.match(await sql(q, ['X'], [V]), /^RECUSADO/, q);
assert.ok(!(await chama('mge_crud_resumir', { rootEntity: 'Usuario', agruparPor: ['Interno'] }, JSON.stringify({ grupos: [{ grupo: { Interno: V } }, { grupo: { 'INTERNO:ano': V } }] }))).includes(V));
assert.match(await chama('mge_relatorio_gerar', { titulo: 'P', rootEntity: 'Usuario', agruparPor: ['CODUSU', 'Interno'] }, V), /^RECUSADO/);
// TSIPAR: o filtro só vale quando cita os parâmetros pelo nome
for (const q of ["SELECT TEXTO FROM TSIPAR WHERE CHAVE = 'PRECALLSERV' OR DESCRICAO LIKE '%FTP%'", 'SELECT TEXTO FROM TSIPAR WHERE CHAVE IN (SELECT CHAVE FROM TSIPAR WHERE CODUSU = 0)', 'SELECT P.TEXTO FROM TSIPAR P JOIN AD_LISTA L ON P.CHAVE = L.CHAVE', "SELECT TEXTO FROM TSIPAR WHERE CHAVE = 'FTPROI'||'SEN'||'HA'", "SELECT TEXTO FROM TSIPAR WHERE NOT CHAVE = 'A'", "SELECT TEXTO FROM TSIPAR WHERE CHAVE NOT IN ('A')", "SELECT TEXTO FROM TSIPAR WHERE CHAVE LIKE 'FTP%'"])
    assert.deepEqual(await sql(q, ['TEXTO'], [V]), [[MASK]], q);
for (const q of ['SELECT DESCRICAO CHAVE, TEXTO FROM TSIPAR', "SELECT 'A' AS CHAVE, TEXTO FROM TSIPAR", 'SELECT L.CHAVE, P.TEXTO FROM TSIPAR P, AD_LISTA L', "SELECT CHAVE, TEXTO FROM TSIPAR WHERE 1=0 UNION SELECT 'A', TEXTO FROM TSIPAR"]) assert.deepEqual(await sql(q, P, ['Acesso', V]), [['Acesso', MASK]], q);
for (const q of ["SELECT TEXTO FROM TSIPAR WHERE CHAVE IN ('PRECALLSERV', 'TOPSWARRANT') AND CODUSU = 0", "SELECT P.TEXTO FROM TSIPAR P WHERE P.CODUSU = 0 AND P.CHAVE = 'PRECALLSERV' ORDER BY 1"]) assert.deepEqual(await sql(q, ['TEXTO'], ['br.com.X']), [['br.com.X']], q);
assert.deepEqual(await sql('SELECT CHAVE, TEXTO FROM TSIPAR', P, ['CHAVEAPIX', V], ['PRIVATE_KEY', V], ['PWCERTIFICADO', V]), [['CHAVEAPIX', MASK], ['PRIVATE_KEY', MASK], ['PWCERTIFICADO', MASK]]);
const par = (criteriaExpression) => chama('mge_crud_load_records', { rootEntity: 'ParametroSistema', criteriaExpression, parameters: [{ type: 'S', value: 'PRECALLSERV' }] }, `<TEXTO>${V}</TEXTO>`);
assert.ok(!(await par('this.CHAVE = ? OR this.CODUSU = 0')).includes(V)); assert.ok((await par('this.CHAVE = ?')).includes(V));
for (const a of [{ agruparPor: ['CHAVE', 'TEXTO'] }, { agruparPor: ['CODUSU'], empilharPor: 'TEXTO' }]) assert.match(await chama('mge_relatorio_gerar', { titulo: 'P', rootEntity: 'ParametroSistema', ...a }, V), /^RECUSADO/);
for (const p of [{ entityName: 'ParametroSistema', fields: ['CHAVE', 'TEXTO'] }, { fields: 'CODUSU,INTERNO' }, { fields: { field: [{ $: 'CODUSU' }, { $: 'INTERNO' }] } }]) for (const payload of [p, JSON.stringify(p)])
    if (!p.fields.field) assert.ok(!(await chama('mge_generic_raw_service', { payload }, JSON.stringify({ result: [['FTPROISENHA', V]] }))).includes(V), JSON.stringify(payload));
assert.match(await chama('mge_generic_raw_service', { payload: { sql: 'SELECT INTERNO X FROM TSIUSU' } }, V), /^RECUSADO/);
// outros formatos
for (const t of [`<campo nome="SENHA">${V}</campo>`, `<field name="SENHA" value="${V}"/>`, `<param name="SENHA"><value>${V}</value></param>`, `<SENHA><value><![CDATA[${V}]]></value></SENHA>`, `<ns:SENHA>${V}</ns:SENHA>`, `{"chave":"SENHA","valor":"${V}"}`, `{"campo":"SENHA","conteudo":"${V}"}`]) assert.ok(!(await chama('mge_crud_find', {}, t)).includes(V), t);
{ const r = await pede('mge_crud_find', {}, { ...texto('ok'), structuredContent: { SENHA: V } }); assert.equal(r.structuredContent, undefined); }
// consultas comuns que eram recusadas
for (const q of ["SELECT * FROM (SELECT V.APELIDO, TO_CHAR(C.DTNEG,'MM') MES, C.QTD*C.VLR VLRNOTA FROM TGFCAB C JOIN TGFVEN V ON V.CODVEND=C.CODVEND) PIVOT (SUM(VLRNOTA) FOR MES IN ('01' JAN,'02' FEV))", 'WITH X AS (SELECT P.CODPARC, SUM(C.VLRNOTA) V FROM TGFCAB C JOIN TGFPAR P ON P.CODPARC=C.CODPARC GROUP BY P.CODPARC) SELECT * FROM X UNION ALL SELECT 0, SUM(V) FROM X', "SELECT P.NOMEPARC, X.* FROM TGFPAR P JOIN (SELECT CODPARC, COUNT(*) Q FROM TGFCAB GROUP BY CODPARC) X ON X.CODPARC=P.CODPARC UNION SELECT 'a', 1, 2 FROM DUAL", "SELECT P.NOMEPARC, T.V || 'x' N FROM TGFPAR P, XMLTABLE('/a' PASSING P.X COLUMNS V VARCHAR2(9) PATH 'b') T"])
    assert.equal(recusaDaProtecao('mge_dbexplorer_query', { sql: q }, {}), null, q);
// o * que traz a senha continua recusado, mesmo por WITH ou subconsulta
for (const q of ['WITH A AS (SELECT * FROM TSIUSU) SELECT 1 X FROM DUAL UNION SELECT * FROM A', 'SELECT 1 X FROM DUAL UNION SELECT * FROM (SELECT * FROM TSIUSU)', 'WITH A AS (SELECT INTERNO FROM TSIUSU) SELECT 1 X FROM DUAL UNION SELECT * FROM A', 'SELECT 1 X FROM DUAL UNION SELECT U.* FROM TSIUSU U JOIN (SELECT 1 A FROM DUAL) B ON 1=1', 'WITH A(X) AS (SELECT * FROM TSIUSU) SELECT X FROM A'])
    assert.match(await sql(q, ['X'], [V]), /^RECUSADO/, q);
// CERTIFICADO curto ainda passa pela busca de CPF e e-mail
for (const v of ['52998224725', 'ana@exemplo.com']) assert.equal(JSON.parse(await chama('mge_crud_find', {}, JSON.stringify({ CERTIFICADO: v }), { mascararDados: true })).CERTIFICADO, MASK);

// ── falhas da segunda revisão ──
// parâmetro comum em consulta de página
for (const q of ['SELECT TOP 10 CHAVE, TEXTO FROM TSIPAR', 'SELECT TOP (10) CHAVE, TEXTO FROM TSIPAR', 'SELECT DISTINCT P.CHAVE, P.TEXTO FROM TSIPAR P', 'SELECT * FROM (SELECT CHAVE, TEXTO FROM TSIPAR ORDER BY CHAVE) WHERE ROWNUM <= 50'])
    assert.deepEqual(await sql(q, P, ['PRECALLSERV', 'br.com.X'], ['FTPROISENHA', V]), [['PRECALLSERV', 'br.com.X'], ['FTPROISENHA', MASK]], q);
assert.deepEqual(await sql("SELECT TEXTO FROM TSIPAR WHERE CHAVE='ESTNEG' FETCH FIRST 1 ROWS ONLY", ['TEXTO'], ['S1']), [['S1']]);
// filtro que não vale
for (const q of ["SELECT TEXTO FROM TSIPAR WHERE CODUSU = 0 -- AND CHAVE = 'PRECALLSERV'", "SELECT TEXTO FROM TSIPAR WHERE CODUSU = 0 /* CHAVE = 'A' */", "SELECT TEXTO FROM TSIPAR WHERE CASE WHEN CHAVE = 'A' AND 1=1 THEN 1 ELSE 1 END = 1"]) assert.deepEqual(await sql(q, ['TEXTO'], [V]), [[MASK]], q);
for (const q of ['SELECT L.*, P.* FROM AD_LISTA L, TSIPAR P', "SELECT 'A'CHAVE, TEXTO FROM TSIPAR", 'SELECT CHAVE, MAX(TEXTO) OVER () TEXTO FROM TSIPAR', 'SELECT * FROM (SELECT DESCRICAO CHAVE, TEXTO FROM TSIPAR) WHERE ROWNUM <= 5']) assert.deepEqual(await sql(q, P, ['Acesso', V]), [['Acesso', MASK]], q);
for (const e of ["this.CODUSU IN (SELECT CODUSU FROM TSIPAR WHERE CHAVE = 'PRECALLSERV')", "this.CODUSU = 0 /* CHAVE = 'A' */"]) assert.ok(!(await par(e)).includes(V), e);
assert.ok(!(await chama('mge_crud_find', { entityName: 'ParametroSistema', criterioFields: { CHAVE: 'ESTNEG' }, filtroPersonalizado: 'this.CODUSU = 0 OR 1=1' }, `<TEXTO>${V}</TEXTO>`)).includes(V));
assert.ok(!(await chama('mge_crud_find', { entityName: 'ParametroSistema', criterioFields: { CHAVE: '' } }, `<TEXTO>${V}</TEXTO>`)).includes(V));
// formatos
for (const t of [`<field name='SENHA'>${V}</field>`, `<field name='SENHA' value='${V}'/>`, `<param name="SENHA"><valor tipo="S">${V}</valor></param>`, `<param name="SENHA"><value><![CDATA[a]${V}]]></value></param>`, `{"parametro":"SENHA","valor":"${V}"}`]) assert.ok(!(await chama('mge_crud_find', {}, t)).includes(V), t);
// SQL
for (const q of ["SELECT JSON_VALUE(JSON_OBJECT(*), '$.INTERNO') X FROM TSIUSU", "SELECT REPLACE(JSON_OBJECT(*),'INTERNO','X') X FROM TSIUSU", "SELECT T.X FROM TSIUSU U, JSON_TABLE(JSON_OBJECT(U.*), '$' COLUMNS X PATH '$.INTERNO') T", 'SELECT A.X FROM TSIUSU U CROSS APPLY (SELECT U.* FROM DUAL) A(X)', 'SELECT DBMS_XMLGEN.GETXML(Q) X FROM AD_Q'])
    assert.match(await sql(q, ['X'], [V]), /^RECUSADO/, q);
const LISTA = Array.from({ length: 20_000 }, (_, i) => i + 100_000).join(',');
for (const q of ['WITH P AS (SELECT * FROM TGFPAR), V AS (SELECT CODPARC C FROM P) SELECT * FROM V UNION ALL SELECT * FROM V', 'WITH D(N) AS (SELECT 1 FROM DUAL), P AS (SELECT * FROM TGFPAR) SELECT D.N, P.NOMEPARC X FROM D, P', `SELECT * FROM TGFPAR WHERE CODPARC IN (${LISTA})`, 'SELECT JSON_OBJECT(*) J FROM TSIUSU', "SELECT DBMS_XMLGEN.GETXML( 'SELECT 1 FROM TGFPRO') A FROM DUAL"])
    assert.equal(recusaDaProtecao('mge_dbexplorer_query', { sql: q }, {}), null, q.slice(0, 90));
assert.match(checkChannel('mge_crud_find', { criteriaExpression: 'REGEXP_LIKE(this.INTERNO, ?)' }, new Set(['mge_crud_find'])), /senha/);

// ── falhas da terceira revisão ──
// metadado XML com aspas simples
for (const a of ['"', "'"]) { const r = await chama('mge_crud_find', {}, `<e><metadata><fields><field name=${a}NOMEUSU${a}/><field name=${a}INTERNO${a}/></fields></metadata><entity><f0>TESTE</f0><f1>${V}</f1></entity></e>`); assert.ok(!r.includes(V) && r.includes('TESTE'), a); }
// o Oracle devolve o apelido em maiúsculas
for (const q of ['SELECT INTERNO usuario_interno FROM TSIUSU', 'SELECT INTERNO AS Usuario_INTERNO FROM TSIUSU', 'SELECT * FROM (SELECT INTERNO x_interno FROM TSIUSU)']) assert.match(await sql(q, ['USUARIO_INTERNO'], [V]), /^RECUSADO/, q);
assert.deepEqual(await sql('SELECT INTERNO AS SENHA FROM TSIUSU', ['SENHA'], [V]), [[MASK]]);
// linha de total: sem a CHAVE não dá para saber de quem é o TEXTO
for (const nada of [null, '', ' ']) assert.deepEqual(await sql('SELECT CHAVE, MAX(TEXTO) AS TEXTO FROM TSIPAR GROUP BY ROLLUP(CHAVE)', P, ['ESTNEG', 'S1'], [nada, V]), [['ESTNEG', 'S1'], [nada, MASK]]);
for (const CHAVE of [null, {}, { $: null }]) assert.equal(JSON.parse(await chama('mge_crud_find', { entityName: 'ParametroSistema' }, JSON.stringify({ CHAVE, TEXTO: V }))).TEXTO, MASK, JSON.stringify(CHAVE));
// empresa trocada no meio: o pedido é conferido de novo pela regra da nova
{
    const trocando = async (ordem, name, args, t) => { let i = 0; const r = await comProtecao({ currentFeatures: () => ({ security: ordem[Math.min(i++, 1)] }), maskOn: () => false }, { params: { name, arguments: args } }, async () => texto(t), recusar, recusas); return r.content[0].text; };
    const OFF = { protegerSegredos: false }; const X = linhas(['X'], [V]); const SQL = 'mge_dbexplorer_query';
    assert.match(await trocando([OFF, {}], SQL, { sql: 'SELECT INTERNO AS X FROM TSIUSU' }, X), /^RECUSADO: a empresa foi trocada/);
    assert.match(await trocando([{}, { mascararDados: true }], SQL, { sql: 'SELECT EMAIL AS X FROM TGFPAR' }, X), /^RECUSADO: a empresa foi trocada/);
    assert.match(await trocando([{}, { bloquearSensiveis: true }], SQL, { sql: 'SELECT CODCID10 AS X FROM TFPFUN' }, X), /^RECUSADO: a empresa foi trocada/);
    assert.match(await trocando([{}, OFF], SQL, { sql: 'SELECT INTERNO AS X FROM TSIUSU' }, X), /^RECUSADO: este SQL/);
    // consulta comum não é descartada, e a nova proteção esconde o que vier
    assert.deepEqual(JSON.parse(await trocando([OFF, { mascararDados: true }], SQL, { sql: 'SELECT CODUSU, INTERNO, EMAIL FROM TSIUSU' }, linhas(['CODUSU', 'INTERNO', 'EMAIL'], [7, V, 'a@b.co']))).rows, [[7, MASK, MASK]]);
}

// ── falhas da quarta revisão: toda forma de pedir a lista e todo formato de nome e valor ──
{
    const RAW = 'mge_generic_raw_service'; const um = [[V]]; const dois = [['7', V]];
    const pedidos = [[{ fields: 'INTERNO' }, um], [{ field: 'INTERNO' }, um], [{ fieldset: { list: 'INTERNO' } }, um], [{ fieldset: 'CODUSU,INTERNO' }, dois], [{ fields: { field: { $: 'INTERNO' } } }, um], [{ fields: { field: { name: 'INTERNO' } } }, um],
        [{ fields: { $: 'CODUSU,INTERNO' } }, dois], [{ fields: 'Usuario.INTERNO' }, um], [{ fields: 'CODUSU;INTERNO' }, dois], [{ fields: 'CODUSU INTERNO' }, dois], [{ colunas: ['CODUSU', 'INTERNO'] }, dois], [{ fields: [{ field: 'INTERNO' }] }, um],
        ['<r><fieldset list="CODUSU,INTERNO"/></r>', dois], ['<r><field>INTERNO</field></r>', um], [{ fields: 'CODUSU,NOMEUSU', colunas: ['CODUSU', 'INTERNO'] }, dois], [{ entityName: 'ParametroSistema', fields: 'TEXTO' }, um]];
    for (const [p, result] of pedidos) for (const payload of typeof p === 'string' ? [p] : [p, JSON.stringify(p)]) for (const s of [{}, { mascararDados: true }])
        assert.ok(!(await chama(RAW, { payload }, JSON.stringify({ result }), s)).includes(V), JSON.stringify(payload));
    // posição sem os nomes na resposta
    for (const t of [JSON.stringify({ entity: { f0: { $: '7' }, f1: { $: V } } }), `<entity><f0>7</f0><f1>${V}</f1></entity>`]) { const r = await chama(RAW, { payload: { fields: 'CODUSU,INTERNO' } }, t); assert.ok(!r.includes(V) && r.includes('7'), r); assert.ok(!(await chama(RAW, { payload: { colunas: 'CODUSU,INTERNO' } }, t)).includes(V)); }
    // pedido sem segredo volta igual
    for (const payload of [{ fields: 'NOMEUSU' }, { fields: 'CODUSU,NOMEUSU' }, { criteria: { field: 'CODUSU' } }]) assert.equal(await chama(RAW, { payload }, JSON.stringify({ result: [['7', 'ANA']] })), JSON.stringify({ result: [['7', 'ANA']] }));
    const formatos = (n) => [`<campo nome="${n}">${V}</campo>`, `<field name="${n}" value="${V}"/>`, `<field value="${V}" name="${n}"/>`, `<field name='${n}' valor='${V}'/>`, `<campo nome="${n}" conteudo="${V}"/>`, `<p name="${n}"><value>${V}</value></p>`, `<p name="${n}"><conteudo>${V}</conteudo></p>`, `<p name="${n}"><![CDATA[${V}]]></p>`,
        `<p><nome>${n}</nome><valor>${V}</valor></p>`, `<p><name><![CDATA[${n}]]></name><value><![CDATA[${V}]]></value></p>`, `<f fieldName="${n}">${V}</f>`, `{"campo":"${n}","valor":"${V}"}`, `{"name":{"$":"${n}"},"value":{"$":"${V}"}}`, JSON.stringify({ x: `<campo nome="${n}">${V}</campo>` }), `falha: {"name":"${n}","value":"${V}"} fim`, `falha: {\\"name\\":\\"${n}\\",\\"value\\":\\"${V}\\"} fim`];
    for (const t of formatos('INTERNO')) assert.ok(!(await chama('mge_crud_find', {}, t)).includes(V), t);
    for (const t of formatos('TEXTO')) assert.ok(!(await chama('mge_crud_find', { entityName: 'ParametroSistema' }, t)).includes(V), t);
    for (const t of formatos('TELEFONE')) assert.ok(!(await chama('mge_crud_find', {}, t, { mascararDados: true })).includes(V), t);
    for (const t of [...formatos('NOMEUSU'), ...formatos('TELEFONE')]) assert.equal(await chama('mge_crud_find', {}, t), t);
    // sensível sai como bloqueado também nesses formatos
    assert.match(await chama('mge_crud_find', {}, `<campo nome="CODCID10">${V}</campo>`, { bloquearSensiveis: true }), /\[bloqueado\]/);
}

// ── quinta revisão: cada formato de XML com cada embrulho do valor ──
{
    const embrulhos = [V, `<![CDATA[${V}]]>`, `\n  <![CDATA[ ${V} ]]>\n`, `<![CDATA[x]]><![CDATA[${V}]]>`, `x<![CDATA[${V}]]>`, `<!-- c -->${V}`, `<value>${V}</value>`, `<value><![CDATA[${V}]]></value>`, `<value xsi:type="s">${V}</value>`, `linha\n${V}`, `<![CDATA[a<b ${V}]]>`, `<![CDATA[]]>${V}`];
    const formatos = (n) => [(e) => `<${n}>${e}</${n}>`, (e) => `<${n} type="S">${e}</${n}>`, (e) => `<a:${n}>${e}</a:${n}>`, (e) => `<campo nome="${n}">${e}</campo>`, (e) => `<nome>${n}</nome><valor>${e}</valor>`, (e) => `<valor>${e}</valor><nome>${n}</nome>`, (e) => `<Usuario_${n}>${e}</Usuario_${n}>`,
        (e) => `<field name="CODUSU"/><field name="${n}"/><f0>7</f0><f1>${e}</f1>`, (e) => `<field/><field name='${n}'/><f0>7</f0><f1 t="1">${e}</f1>`, (e) => `<field name="A"/><f0>7</f0><field name="B"/><field name="${n}"/><f0>7</f0><f1>${e}</f1>`, (e) => `<${n}>${e}`];
    for (const [n, args, s] of [['INTERNO', {}, {}], ['TEXTO', { entityName: 'ParametroSistema' }, {}], ['TELEFONE', {}, { mascararDados: true }]]) for (const e of embrulhos) {
        for (const f of formatos(n)) for (const t of [`<r>${f(e)}</r>`, JSON.stringify({ responseBody: `<r>${f(e)}</r>` })]) { const r = await chama('mge_crud_find', args, t, s); assert.ok(!r.includes(V), t); assert.equal(/>7</.test(r), />7</.test(t), r); }
        for (const p of [{ fields: `CODUSU,${n}` }, { colunas: `CODUSU,${n}` }]) assert.ok(!(await chama('mge_generic_raw_service', { payload: { ...args, ...p } }, `<e><f0>7</f0><f1>${e}</f1></e>`, s)).includes(V), `${JSON.stringify(p)} ${e}`);
    }
    // sem segredo, volta igual em todo embrulho
    for (const e of embrulhos) for (const f of formatos('NOMEUSU')) assert.equal(await chama('mge_crud_find', {}, `<r>${f(e)}</r>`), `<r>${f(e)}</r>`);
    // esconde só o campo: vizinhos, atributos e rótulos continuam
    const x = `<r a="1"><CODUSU>7</CODUSU><INTERNO><![CDATA[${V}]]></INTERNO><NOMEUSU>ANA</NOMEUSU><p name="SENHA" valor='${V}'/><!-- c --><Q/></r>`;
    assert.equal(await chama('mge_crud_find', {}, x), `<r a="1"><CODUSU>7</CODUSU><INTERNO>${MASK}</INTERNO><NOMEUSU>ANA</NOMEUSU><p name="SENHA" valor="${MASK}"/><!-- c --><Q/></r>`);
    const rotulo = '<column name="TELEFONE"><description>Telefone</description></column>'; assert.equal(await chama('mge_crud_find', {}, rotulo, { mascararDados: true }), rotulo);
    assert.ok(!(await chama('mge_crud_find', {}, `<p name="INTERNO"><x>${V}</x></p>`)).includes(V));
}

// WhatsApp não filtra por senha
assert.match(checkChannel('mge_crud_find', { criteriaExpression: "this.SENHA = 'x'" }, new Set(['mge_crud_find'])), /senha/);
for (const a of [{ criterioFields: { SENHA: 'x' } }, { criteriaExpression: 'this.Interno LIKE ?' }]) assert.match(checkChannel('mge_crud_find', a, new Set(['mge_crud_find'])), /senha/);
for (const a of [{ criteriaExpression: "this.NOMEPARC LIKE '%CLIENTE INTERNO%'" }, { criteriaExpression: 'this.DESCRPROD LIKE ?', parameters: [{ type: 'S', value: '%TOKEN USB%' }] }]) assert.equal(checkChannel('mge_crud_find', a, new Set(['mge_crud_find'])), null);

// custo proporcional ao texto: uma palavra enorme não pode travar o gateway, que atende todas as empresas
for (const q of ['A', '_', 'CHAVE', 'AS', ' ', '(', '.', "'", 'A ', 'A.', 'A,'].flatMap((x) => { const g = x.repeat(Math.floor(200_000 / x.length)); return [`SELECT ${g} FROM TSIPAR`, `SELECT TEXTO FROM TSIPAR WHERE ${g}`, `WITH X AS (SELECT * FROM TSIUSU), ${g} SELECT 1 FROM DUAL`, `SELECT ${g.slice(0, 18_000)} FROM TSIPAR`, `WITH X AS (SELECT * FROM TSIUSU), ${g.slice(0, 90_000)} SELECT 1 FROM DUAL`, `SELECT * FROM TSIUSU ${g.slice(0, 90_000)}`]; }))
    for (const s of [{}, { mascararDados: true }]) { const i = cpu(); await chama('mge_dbexplorer_query', { sql: q }, '{}', s); assert.ok(cpu() - i < 1000, `${q.slice(0, 50)} (${q.length}) ${JSON.stringify(s)}: ${Math.round(cpu() - i)} ms`); }
for (const t of ['SENHA'.repeat(200_000), 'a_'.repeat(400_000) + 'INTERNO', '<![CDATA['.repeat(100_000) + 'INTERNO', '<!--'.repeat(200_000) + 'INTERNO', '<INTERNO>'.repeat(60_000) + '</INTERNO>'.repeat(60_000), Array.from({ length: 60_000 }, (_, k) => `<f${k}>`).join('') + 'INTERNO', '<INTERNO/>'.repeat(60_000), '</INTERNO>'.repeat(60_000), '<nome>'.repeat(100_000), '<nome>SENHA</nome>'.repeat(40_000), '"name":"SENHA",'.repeat(40_000), '<p name="SENHA"><value '.repeat(40_000), '<value '.repeat(80_000), '"name"'.repeat(80_000) + ' '.repeat(80_000), '<SENHA>'.repeat(100_000), '<SENHA><![CDATA['.repeat(60_000), `<SENHA>${' '.repeat(400_000)}`, `<a ${'nome="'.repeat(100_000)}>`, JSON.stringify({ x: 'KEY '.repeat(300_000) })]) { const i = cpu(); await chama('mge_crud_find', {}, t); assert.ok(cpu() - i < 1500, `${Math.round(cpu() - i)} ms`); }
for (const q of [`SELECT ${'('.repeat(3000)}SENHA${')'.repeat(3000)} X FROM TSIUSU`, `SELECT ${'COUNT( '.repeat(12_000)} FROM TSIUSU PIVOT`, `SELECT ${'AD_'.repeat(30_000)} FROM TSIUSU`, `SELECT ${'AD_'.repeat(200_000)} FROM T`, `SELECT ${'CHAVE '.repeat(15_000)} FROM TSIPAR`, `SELECT TEXTO FROM TSIPAR WHERE CHAVE IN (${"'A',".repeat(15_000)}`]) { const i = cpu(); recusaDaProtecao('mge_dbexplorer_query', { sql: q }, {}); assert.ok(cpu() - i < 1500, `${q.slice(0, 20)} ${Math.round(cpu() - i)} ms`); }
console.log('segredos: ok');
