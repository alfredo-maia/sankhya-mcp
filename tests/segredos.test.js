// Senha, token e chave do ERP escondidos em toda empresa (core/segredos.js). Só dados fictícios.
import assert from 'node:assert/strict';
import { MASK } from '../core/lgpd-mask.js';
import { comProtecao, recusaDaProtecao, sqlRenomeiaSegredo } from '../core/protecao-dados.js';
import { isSecretField } from '../core/segredos.js';
import { checkChannel } from '../core/channel-guard.js';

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

// WhatsApp não filtra por senha
assert.match(checkChannel('mge_crud_find', { criteriaExpression: "this.SENHA = 'x'" }, new Set(['mge_crud_find'])), /senha/);

// custo proporcional ao texto
for (const t of ['SENHA'.repeat(200_000), 'a_'.repeat(400_000) + 'INTERNO', '<SENHA>'.repeat(100_000), JSON.stringify({ x: 'KEY '.repeat(300_000) })]) { const i = Date.now(); await chama('mge_crud_find', {}, t); assert.ok(Date.now() - i < 1500, `${Date.now() - i} ms`); }
for (const q of [`SELECT ${'('.repeat(3000)}SENHA${')'.repeat(3000)} X FROM TSIUSU`, `SELECT ${'COUNT( '.repeat(12_000)} FROM TSIUSU PIVOT`, `SELECT ${'AD_'.repeat(30_000)} FROM TSIUSU`, `SELECT ${'AD_'.repeat(200_000)} FROM T`]) { const i = Date.now(); sqlRenomeiaSegredo(q); assert.ok(Date.now() - i < 1500, `${q.slice(0, 20)} ${Date.now() - i} ms`); }
console.log('segredos: ok');
