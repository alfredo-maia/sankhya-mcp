// Filtro por campo de ligação no critério do crud (caso real da Zapi, 18/12/2026, depois do #125):
// o <expression> do loadRecords é SQL sobre a tabela da raiz e não resolve ligação — nem
// "Parceiro.TIPPESSOA = 'J'" nem "this.Parceiro.TIPPESSOA = 'J'" (ORA-00904
// "CABECALHONOTA"."PARCEIRO"."TIPPESSOA"); "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE
// TIPPESSOA = 'J')" funcionou. O MCP traduz o predicado simples para essa subconsulta pela chave da
// ligação (dicionário) e recusa o que não traduz com segurança, antes de chamar o Sankhya.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { traduzirLigacoes, predicadosDeLigacao } from '../core/crud-ligacao.js';
import { dicaLigacao, validarResumo, resumir } from '../core/crud-paging.js';
import { ligacoesCitadas } from '../core/perm-guard.js';

// dicionário falso: ligações (origem>ligação) e colunas das tabelas
const LIG = {
    'CabecalhoNota>Parceiro': { tabela: 'TGFPAR', pares: [{ orig: 'CODPARC', dest: 'CODPARC' }] },
    'CabecalhoNota>TipoOperacao': { tabela: 'TGFTOP', pares: [{ orig: 'CODTIPOPER', dest: 'CODTIPOPER' }, { orig: 'DHTIPOPER', dest: 'DHALTER' }] },
    'CabecalhoNota>Vendedor': { tabela: 'TGFVEN', pares: [{ orig: 'CODVEND', dest: 'CODVEND' }] },
    'Parceiro>Cidade': { tabela: 'TSICID', pares: [{ orig: 'CODCID', dest: 'CODCID' }] },
    'Parceiro>TipoNegociacao': { tabela: 'TGFTPV', pares: [{ orig: 'CODTIPVENDA', dest: 'CODTIPVENDA' }, { orig: 'DHTIPVENDA', dest: 'DHALTER' }] },
};
const COLS = { TGFPAR: ['CODPARC', 'TIPPESSOA', 'NOMEPARC', 'CODCID', 'ATIVO', 'EMAIL', 'CODTIPVENDA'], TGFTOP: ['CODTIPOPER', 'DHALTER', 'TIPMOV'], TSICID: ['CODCID', 'NOMECID', 'UF'], TGFVEN: ['CODVEND', 'APELIDO'], TGFTPV: ['CODTIPVENDA', 'DHALTER', 'DESCRTIPVENDA'] };
const chamadas = [];
const resolver = async (o, l) => { chamadas.push(`${o}>${l}`); const r = LIG[`${o}>${l}`]; return r ? { ...r, campos: COLS[r.tabela] } : null; };
const tr = (e, raiz = 'CabecalhoNota') => traduzirLigacoes(e, raiz, resolver);

// ─── caso real da Zapi, com e sem this ───
const real = "this.DTNEG >= ? AND this.DTNEG <= ? AND this.CODEMP <> 3 AND this.CODTIPOPER IN (55,97) AND Parceiro.TIPPESSOA = 'J'";
const esperado = "this.DTNEG >= ? AND this.DTNEG <= ? AND this.CODEMP <> 3 AND this.CODTIPOPER IN (55,97) AND this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')";
assert.equal((await tr(real)).expressao, esperado);
assert.equal((await tr(real.replace('Parceiro.', 'this.Parceiro.'))).expressao, esperado);
assert.equal((await tr("THIS.Parceiro.TIPPESSOA = 'J'")).expressao, "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')");
// campo em minúsculas vira maiúsculas; traduzidas mostra o antes e o depois
const t1 = await tr("Parceiro.tippessoa='J'");
assert.equal(t1.expressao, "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA ='J')");
assert.deepEqual(t1.traduzidas, [{ de: "Parceiro.tippessoa='J'", para: t1.expressao }]);

// ─── IN, NOT IN, LIKE, BETWEEN, IS [NOT] NULL, ?, número, aspas escapadas ───
assert.equal((await tr("Parceiro.TIPPESSOA IN ('J', 'F')")).expressao, "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA IN ('J', 'F'))");
assert.equal((await tr('Parceiro.CODCID NOT IN (?, ?, 10)')).expressao, 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE CODCID NOT IN (?, ?, 10))');
assert.equal((await tr("this.Parceiro.NOMEPARC LIKE 'D''AGUA%'")).expressao, "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE NOMEPARC LIKE 'D''AGUA%')");
assert.equal((await tr('Parceiro.NOMEPARC NOT LIKE ?')).expressao, 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE NOMEPARC NOT LIKE ?)');
assert.equal((await tr('Parceiro.EMAIL IS NULL')).expressao, 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE EMAIL IS NULL)');
assert.equal((await tr('Parceiro.EMAIL is not null')).expressao, 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE EMAIL is not null)');
assert.equal((await tr('Parceiro.CODCID BETWEEN ? AND 100 AND this.CODEMP = 1')).expressao, 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE CODCID BETWEEN ? AND 100) AND this.CODEMP = 1');
// a ordem dos ? não muda: cada um fica no mesmo lugar do texto
const q = (await tr('this.DTNEG >= ? AND Parceiro.CODCID = ? AND this.CODEMP = ?')).expressao;
assert.equal(q, 'this.DTNEG >= ? AND this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE CODCID = ?) AND this.CODEMP = ?');
// entre parênteses e com OR
assert.equal((await tr("(Parceiro.TIPPESSOA = 'J' OR Vendedor.APELIDO = ?)")).expressao,
    "(this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J') OR this.CODVEND IN (SELECT CODVEND FROM TGFVEN WHERE APELIDO = ?))");

// ─── ligação aninhada e chave composta ───
assert.equal((await tr("Parceiro.Cidade.NOMECID = 'GOIANIA'")).expressao,
    "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE CODCID IN (SELECT CODCID FROM TSICID WHERE NOMECID = 'GOIANIA'))");
// chave composta: IN de várias colunas, com o this FORA da subconsulta (o mesmo formato comprovado na
// Zapi com this.CODPARC IN (SELECT ...)); EXISTS correlacionado dependeria do Sankhya trocar o this
// dentro da subconsulta, o que ainda não foi comprovado (revisão do item 5)
assert.equal((await tr("TipoOperacao.TIPMOV = 'V'")).expressao,
    "(this.CODTIPOPER, this.DHTIPOPER) IN (SELECT CODTIPOPER, DHALTER FROM TGFTOP WHERE TIPMOV = 'V')");
// chave composta num nível aninhado: sem this, também vira IN de várias colunas
assert.equal((await tr("Parceiro.TipoNegociacao.DESCRTIPVENDA = 'A VISTA'")).expressao,
    "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE (CODTIPVENDA, DHTIPVENDA) IN (SELECT CODTIPVENDA, DHALTER FROM TGFTPV WHERE DESCRTIPVENDA = 'A VISTA'))");
let r;

// ─── predicado complexo: recusado ANTES do Sankhya, com a subconsulta pronta ───
for (const e of ["UPPER(Parceiro.NOMEPARC) LIKE 'A%'", "NVL(Parceiro.EMAIL, 'x') = 'x'", 'Parceiro.CODCID = this.CODEMP', 'NOT Parceiro.ATIVO = ?', "Parceiro.NOMEPARC || 'x' = ?", 'Parceiro.CODCID = ? + 1', "this.CODEMP = Parceiro.CODCID"]) {
    r = await tr(e);
    assert.ok(r.erro, e);
    assert.match(r.erro, /não traduz com segurança/, e);
    assert.match(r.erro, /Escreva como subconsulta: this\.CODPARC IN \(SELECT CODPARC FROM TGFPAR WHERE <condição com (NOMEPARC|EMAIL|CODCID|ATIVO)>\)/, e);
}
// aninhada complexa: modelo aninhado
assert.match((await tr('LOWER(Parceiro.Cidade.UF) = ?')).erro, /this\.CODPARC IN \(SELECT CODPARC FROM TGFPAR WHERE CODCID IN \(SELECT CODCID FROM TSICID WHERE <condição com UF>\)\)/);
// ligação que não existe, campo que não existe, dicionário fora do ar
assert.match((await tr('Parceir.TIPPESSOA = ?')).erro, /não tem a ligação Parceir/);
assert.match((await tr('Parceiro.NAOEXISTE = ?')).erro, /NAOEXISTE não é campo de Parceiro \(TGFPAR\)/);
assert.match((await traduzirLigacoes('Parceiro.ATIVO = ?', 'CabecalhoNota', async () => { throw new Error('rede'); })).erro, /Não foi possível ler agora a ligação Parceiro/);
// nome de tabela/coluna estranho vindo do dicionário não entra no SQL
assert.match((await traduzirLigacoes('Parceiro.ATIVO = ?', 'CabecalhoNota', async () => ({ tabela: "TGFPAR' --", pares: [{ orig: 'CODPARC', dest: 'CODPARC' }], campos: ['ATIVO'] }))).erro, /não tem a ligação/);

// comentário depois do predicado simples não o torna complexo
assert.equal((await tr("Parceiro.ATIVO = 'S' -- x")).expressao, "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE ATIVO = 'S') -- x");
assert.equal((await tr("Parceiro.ATIVO = 'S' /* ativo */ AND this.CODEMP = 1")).expressao, "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE ATIVO = 'S') /* ativo */ AND this.CODEMP = 1");
assert.match((await tr("Parceiro.CODCID = 1 /* x */ + 1")).erro, /não traduz com segurança/, 'depois do comentário ainda vale a regra');
// ligação com condição extra no dicionário (TDDLIG.EXPRESSAO): traduzir ampliaria o filtro → recusa
r = await traduzirLigacoes("Parceiro.ATIVO = 'S'", 'CabecalhoNota', async () => ({ tabela: 'TGFPAR', pares: [{ orig: 'CODPARC', dest: 'CODPARC' }], campos: ['ATIVO'], condicao: "this.TIPPESSOA = 'F'" }));
assert.match(r.erro, /condição/);
assert.match(r.erro, /TIPPESSOA = 'F'/);
assert.match(r.erro, /this\.CODPARC IN \(SELECT CODPARC FROM TGFPAR WHERE <condição com ATIVO>\)/);

// ─── o que NÃO é ligação fica intocado (e nem consulta o dicionário) ───
chamadas.length = 0;
for (const e of [
    "this.OBSERVACAO = 'Parceiro.NOMEPARC' AND this.OBS = 'd''Agua Parceiro.X'", // literal
    'DTNEG >= ? AND VLRNOTA > 1.5',                                               // campo simples e número
    'TGFCAB.CODEMP = 1 AND CAB.NUNOTA = ?',                                       // tabela/apelido em maiúsculas
    '"Parceiro"."X" = 1',                                                         // aspas duplas
    'Pkg.Funcao(this.NUNOTA) = 1',                                                // chamada qualificada
    "this.CODPARC IN (SELECT P.CODPARC FROM TGFPAR P WHERE P.TIPPESSOA = 'J')",   // subconsulta da pessoa
    "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')",
    "this.X = 1 /* Parceiro.TIPPESSOA = 'J' */",                                  // comentário
    '', '1 = 1',
]) {
    const t = await tr(e);
    assert.equal(t.erro, undefined, e);
    assert.equal(t.expressao, e, e);
}
assert.deepEqual(chamadas, [], 'sem ligação não consulta o dicionário');
assert.deepEqual(predicadosDeLigacao("this.OBS = 'Parceiro.X'"), []);

// ─── a trava continua vendo a ligação original (mesma decisão de antes para Parceiro) ───
assert.deepEqual(ligacoesCitadas({ criteriaExpression: real }), ['Parceiro']);
assert.deepEqual(ligacoesCitadas({ criteriaExpression: "this.Parceiro.Cidade.NOMECID = 'X'" }), ['Parceiro', 'Cidade']);

// ─── erro do Oracle que ainda chegar: dica certa, inclusive com nome de 3 partes ───
const ora3 = 'ORA-00904: "CABECALHONOTA"."PARCEIRO"."TIPPESSOA": identificador inválido';
assert.match(dicaLigacao(ora3), /^PARCEIRO\.TIPPESSOA:/);
assert.match(dicaLigacao(ora3), /subconsulta/);
assert.doesNotMatch(dicaLigacao(ora3), /use this\.Ligacao\.CAMPO/, 'this.Ligacao.CAMPO também falha: não pode ser a dica');
assert.match(dicaLigacao('ORA-00904: "PARCEIRO"."TIPPESSOA": invalid identifier'), /^PARCEIRO\.TIPPESSOA:/);
// 2 partes com o apelido da raiz: é erro de nome de campo, não de ligação
const raizErrada = dicaLigacao('ORA-00904: "CABECALHONOTA"."CAMPOX": identificador inválido', 'CabecalhoNota');
assert.match(raizErrada, /CAMPOX não é campo de CabecalhoNota/);
assert.doesNotMatch(raizErrada, /Se CABECALHONOTA é uma ligação/);
// o exemplo segue a ligação (não é sempre TGFPAR/CODPARC)
assert.doesNotMatch(dicaLigacao('ORA-00904: "CABECALHONOTA"."VENDEDOR"."APELIDO": x', 'CabecalhoNota'), /TGFPAR/);
assert.equal(dicaLigacao('ORA-00904: "TIPPESSOA": identificador inválido'), null, 'campo simples inexistente não é erro de ligação');
assert.equal(dicaLigacao('outro erro'), null);

// ─── mge_crud_resumir e mge_crud_load_records (handlers) ───
const dir = mkdtempSync(path.join(tmpdir(), 'crud-ligacao-subconsulta-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_QUERY_STRATEGY: 'direct',
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });
const { default: axios } = await import('axios');
const { setCachedSession } = await import('../core/session.js');
const { default: ferramentas } = await import('../tools/dbexplorer-crud.js');
const { default: resumoTools, ligacaoDaEntidade } = await import('../tools/crud-resumo.js');
const load = ferramentas.find((t) => t.definition.name === 'mge_crud_load_records');
const resumo = resumoTools[0];
for (const d of [load.definition.inputSchema.properties.criteriaExpression.description, resumo.definition.inputSchema.properties.criteriaExpression.description]) {
    assert.match(d, /subconsulta/);
    assert.match(d, /this\.CODPARC IN \(SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J'\)/);
    assert.doesNotMatch(d, /SEMPRE com this/);
}
setCachedSession({ jsessionid: 'sessao-teste', obtainedAt: Date.now() });
const corpos = []; const sqls = [];
let resposta = '<serviceResponse status="1"><responseBody><entities total="0"></entities></responseBody></serviceResponse>';
const json = (cols, rows) => ({ status: 200, data: { status: '1', responseBody: { fieldsMetadata: cols.map((name) => ({ name })), rows } } });
axios.post = async (url, body) => {
    if (/DbExplorerSP\.executeQuery/.test(url)) {
        const sql = typeof body === 'string' ? JSON.parse(body).requestBody.sql : body.requestBody.sql;
        sqls.push(sql);
        if (/FROM TDDLGC|TDDLGC G/.test(sql)) {
            return /O\.NOMEINSTANCIA = 'CabecalhoNota' AND D\.NOMEINSTANCIA = 'Parceiro'/.test(sql) ? json(['NOMETAB', 'ORIG', 'DEST'], [['TGFPAR', 'CODPARC', 'CODPARC']]) : json(['NOMETAB', 'ORIG', 'DEST'], []);
        }
        if (/FROM TDDCAM WHERE NOMETAB = 'TGFPAR'$/.test(sql)) return json(['NOMECAMPO'], COLS.TGFPAR.map((c) => [c]));
        if (/FROM TDDINS WHERE NOMEINSTANCIA = 'CabecalhoNota'/.test(sql)) return json(['NOMETAB'], [['TGFCAB']]);
        if (/USER_CONSTRAINTS/.test(sql)) return json(['COLUMN_NAME'], [['NUNOTA']]);
        if (/SELECT TIPCAMPO FROM TDDCAM/.test(sql)) return json(['TIPCAMPO'], [['I']]);
        throw new Error(`SQL inesperado: ${sql}`);
    }
    assert.match(url, /CRUDServiceProvider\.loadRecords/);
    corpos.push(String(body));
    return { status: 200, data: resposta };
};
const sub = 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = &apos;J&apos;)';
// load_records (página): o XML enviado já leva a subconsulta
let out = await load.handler({ rootEntity: 'CabecalhoNota', fieldset: 'NUNOTA', criteriaExpression: real });
assert.ok(!out.isError, out.content?.[0]?.text);
assert.ok(corpos[0].includes(`AND ${sub}</expression>`), corpos[0]);
assert.doesNotMatch(corpos[0], /Parceiro\.TIPPESSOA/);
// todas=true
out = await load.handler({ rootEntity: 'CabecalhoNota', fieldset: 'NUNOTA', criteriaExpression: "this.Parceiro.TIPPESSOA = 'J'", todas: true });
assert.ok(!out.isError, out.content?.[0]?.text);
assert.ok(corpos[1].includes(`(${sub})`), corpos[1]);
// resumo
resposta = '<serviceResponse status="1"><responseBody><entities total="0"><metadata><fields><field name="NUNOTA"/><field name="VLRNOTA"/></fields></metadata></entities></responseBody></serviceResponse>';
out = await resumo.handler({ rootEntity: 'CabecalhoNota', criteriaExpression: real, somar: ['VLRNOTA'] });
assert.ok(!out.isError, out.content?.[0]?.text);
assert.ok(corpos[2].includes(`AND ${sub})</expression>`), corpos[2]);
// a ligação é lida do dicionário uma vez e fica em cache
assert.equal(sqls.filter((s) => /TDDLGC/.test(s)).length, 1);
// predicado complexo e ligação inexistente: recusa sem chamar o loadRecords
const n = corpos.length;
out = await resumo.handler({ rootEntity: 'CabecalhoNota', criteriaExpression: "UPPER(Parceiro.NOMEPARC) LIKE 'A%'" });
assert.equal(out.isError, true);
assert.match(out.content[0].text, /this\.CODPARC IN \(SELECT CODPARC FROM TGFPAR WHERE <condição com NOMEPARC>\)/);
out = await load.handler({ rootEntity: 'CabecalhoNota', criteriaExpression: 'Empresa.NOMEFANTASIA = ?' });
assert.equal(out.isError, true);
assert.match(out.content[0].text, /não tem a ligação Empresa/);
assert.equal(corpos.length, n, 'recusa antes de chamar o Sankhya');
// se o Oracle ainda recusar com "X"."Y"."Z", o erro diz como escrever
resposta = `<serviceResponse status="0"><statusMessage><![CDATA[${ora3}]]></statusMessage></serviceResponse>`;
out = await load.handler({ rootEntity: 'CabecalhoNota', criteriaExpression: '1 = 1' });
assert.equal(out.isError, true);
assert.match(out.content[0].text, /PARCEIRO\.TIPPESSOA: o critério é SQL/);
// nome de campo errado na raiz: a dica manda conferir o campo, também no handler
resposta = '<serviceResponse status="0"><statusMessage><![CDATA[ORA-00904: "CABECALHONOTA"."CAMPOX": identificador inválido]]></statusMessage></serviceResponse>';
out = await load.handler({ rootEntity: 'CabecalhoNota', criteriaExpression: 'this.CAMPOX = 1' });
assert.equal(out.isError, true);
assert.match(out.content[0].text, /CAMPOX não é campo de CabecalhoNota/);
await assert.rejects(resumir(validarResumo({ rootEntity: 'CabecalhoNota', criteriaExpression: 'this.CAMPOX = 1' }), {
    chave: async () => ({ campos: ['NUNOTA'], numerica: true }),
    loadRecords: async () => resposta,
}), /CAMPOX não é campo de CabecalhoNota/);
resposta = `<serviceResponse status="0"><statusMessage><![CDATA[${ora3}]]></statusMessage></serviceResponse>`;
await assert.rejects(resumir(validarResumo({ rootEntity: 'CabecalhoNota', criteriaExpression: '1 = 1' }), {
    chave: async () => ({ campos: ['NUNOTA'], numerica: true }),
    loadRecords: async () => resposta,
}), /PARCEIRO\.TIPPESSOA: o critério é SQL/);
// resolvedor do dicionário: nome inválido nunca vai para o SQL
assert.equal(await ligacaoDaEntidade("CabecalhoNota' OR '1'='1", 'Parceiro', async () => { throw new Error('não devia consultar'); }), null);
// resposta vazia (falha passageira) não fica em cache como "ligação não existe"
let vazio = true;
const qLig = async (sql) => (/TDDLGC/.test(sql)
    ? { responseBody: { rows: vazio ? [] : [['TGFTOP', 'DHTIPOPER', 'DHALTER', null], ['TGFTOP', 'CODTIPOPER', 'CODTIPOPER', '@ref-param[show-on-ui=true]']] } }
    : { responseBody: { rows: COLS.TGFTOP.map((c) => [c]) } });
assert.equal(await ligacaoDaEntidade('NotaTeste', 'TipoOperacao', qLig), null);
vazio = false;
const top = await ligacaoDaEntidade('NotaTeste', 'TipoOperacao', qLig);
assert.ok(top, 'depois da falha passageira, lê de novo');
// chave composta: cada par sai da mesma linha do dicionário (a ordem das linhas não importa)
assert.deepEqual(top.pares, [{ orig: 'DHTIPOPER', dest: 'DHALTER' }, { orig: 'CODTIPOPER', dest: 'CODTIPOPER' }]);
assert.equal(top.condicao, null, '@ref-param não é condição');
assert.equal((await traduzirLigacoes("TipoOperacao.TIPMOV = 'V'", 'NotaTeste', (o, l) => ligacaoDaEntidade(o, l, qLig))).expressao,
    "(this.DHTIPOPER, this.CODTIPOPER) IN (SELECT DHALTER, CODTIPOPER FROM TGFTOP WHERE TIPMOV = 'V')");
// condição SQL na EXPRESSAO da ligação é devolvida (e a tradução recusa)
const qCond = async (sql) => (/TDDLGC/.test(sql)
    ? { responseBody: { rows: [['TGFPAR', 'CODPARC', 'CODPARC', "@ref-param[show-on-ui=true]this.ATIVO = 'S'"]] } }
    : { responseBody: { rows: COLS.TGFPAR.map((c) => [c]) } });
assert.equal((await ligacaoDaEntidade('NotaCond', 'Parceiro', qCond)).condicao, "this.ATIVO = 'S'");

console.log('crud-ligacao-subconsulta: ok');
