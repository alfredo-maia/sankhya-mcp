// Trava de permissões do Sankhya no gateway (core/perm-guard.js + core/sankhya-perm-source.js).
// ERP falso que responde às consultas de dicionário e permissões; cada regra tem um caso que
// libera (controle positivo) e outro que nega. Fuso do Brasil: datas sem hora são do calendário.
process.env.TZ = 'America/Sao_Paulo';
import assert from 'node:assert/strict';
import { checkPerm, ligacoesCitadas } from '../core/perm-guard.js';
import { criarFontePermissoes, linhasDaConsulta } from '../core/sankhya-perm-source.js';
import { usuarioAtivo } from '../core/sankhya-perm.js';
import { READ_TOOLS } from '../core/tool-policy.js';

const CN = 'br.com.sankhya.com.mov.CentralNotas';        // tela de TGFCAB (data-domains)
const PAR = 'br.com.sankhya.core.cad.parceiros';
const PROD = 'br.com.sankhya.core.cad.produtos';
const FINT = 'br.com.sankhya.fin.cad.movimentacaoFinanceira';

function erp(over = {}) {
    const db = {
        instancias: [
            ['CabecalhoNota', 'TGFCAB', null], ['Parceiro', 'TGFPAR', PAR], ['Financeiro', 'TGFFIN', null],
            ['Estoque', 'TGFEST', null], ['Voa', 'TGFVOA', null], ['Produto', 'TGFPRO', PROD],
            ["Nota'Estranha", 'TGFCAB', null], ['TelaNova', 'AD_TELANOVA', null], ['Legada', 'AD_LEGADA', null],
        ],
        controles: [['br.com.sankhya.menu.adicional.AD_TELANOVA', 'TelaNova'], ['br.com.sankhya.tela.nova', 'Legada']],
        legado: [['br.com.sankhya.tela.nova', 'br.com.sankhya.tela.velha']],
        usuarios: { 0: [0, 0, null], 51: [51, 10, null], 52: [52, 10, null], 60: [60, 20, '2020-01-01 00:00:00.0'] },
        adicionais: { 52: [[30, '2026-01-01 00:00:00.0', null], [31, '2020-01-01 00:00:00.0', '2020-12-31 00:00:00.0']] },
        per: [
            [CN, 0, 10, '200'],          // grupo 10: Consultar na Central de Notas
            [PAR, 0, 10, '9'],           // grupo 10: Parceiro só I/A, sem C
            [PAR, 52, 0, '800'],         // usuário 52 manda usar o grupo para C
            [FINT, 0, 30, '200'],        // grupo adicional 30: Financeiro
            [FINT, 0, 31, '200'],        // grupo adicional 31 (vencido): Financeiro
            [CN, 52, 0, '0'],            // usuário 52 anula o grupo na Central de Notas
            [`${PROD}__2`, 0, 10, '200'], // variação da tela de produtos
            ['br.com.sankhya.tela.velha', 0, 10, '200'], // tela legada
        ],
        ...over,
    };
    const sent = [];
    const r = (cols, rows) => ({ content: [{ type: 'text', text: JSON.stringify({ status: '1', responseBody: { fieldsMetadata: cols.map((name) => ({ name })), rows } }) }] });
    const inList = (sql, col) => {
        const m = new RegExp(`${col} IN \\(([^)]*)\\)`).exec(sql);
        return m ? [...m[1].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'")) : [];
    };
    const call = async (sql) => {
        sent.push(sql);
        if (db.falha?.test(sql)) return { isError: true, content: [{ type: 'text', text: 'erro' }] };
        let m;
        if ((m = /FROM TDDINS WHERE NOMEINSTANCIA = '((?:[^']|'')*)'$/.exec(sql))) {
            const nome = m[1].replace(/''/g, "'");
            return r(['NOMETAB'], db.instancias.filter((i) => i[0] === nome).map((i) => [i[1]]));
        }
        if ((m = /FROM TDDINS WHERE NOMETAB = '([A-Z0-9_]+)'$/.exec(sql))) return r(['NOMEINSTANCIA', 'NOMETAB', 'RESOURCEID'], db.instancias.filter((i) => i[1] === m[1]));
        if (/FROM TRDPCO E INNER JOIN/.test(sql)) { const ents = inList(sql, 'E.VALOR'); return r(['RESOURCEID', 'ENTITYNAME'], db.controles.filter((c) => ents.includes(c[1]))); }
        if (/FROM TRDCON/.test(sql)) { const rids = inList(sql, 'PCO2.VALOR'); return r(['RID', 'LEG'], db.legado.filter((l) => rids.includes(l[0]))); }
        if ((m = /FROM TSIUSU WHERE CODUSU = (\d+)$/.exec(sql))) return r(['CODUSU', 'CODGRUPO', 'DTLIMACESSO'], db.usuarios[m[1]] ? [db.usuarios[m[1]]] : []);
        if ((m = /FROM TSIGPU WHERE CODUSU = (\d+)$/.exec(sql))) return r(['CODGRUPO', 'DATAINICIO', 'DATAFIM'], db.adicionais[m[1]] ?? []);
        if (/FROM TDDPER/.test(sql)) {
            const u = Number(/CODUSU = (\d+) AND CODGRUPO = 0/.exec(sql)[1]);
            const gs = /CODGRUPO IN \(([^)]*)\)/.exec(sql)[1].split(',').map(Number);
            const rows = db.per.filter(([, cu, cg]) => (cu === u && cg === 0) || (cu === 0 && gs.includes(cg)));
            return db.truncar ? { content: [{ type: 'text', text: JSON.stringify({ status: '1', __truncated: true, responseBody: { fieldsMetadata: [], rows: [] } }) }] } : r(['IDACESSO', 'CODUSU', 'CODGRUPO', 'ACESSO'], rows);
        }
        throw new Error(`SQL inesperado: ${sql}`);
    };
    return { db, sent, call };
}

let agora = Date.UTC(2026, 11, 8, 15);
const montar = (over) => { const e = erp(over); return { ...e, fonte: criarFontePermissoes(e.call, { agora: () => agora }) }; };
const pode = async (fonte, codUsu, name, args) => checkPerm(name, args, { codUsu, fonte });
const find = (ent, fields = ['X']) => ['mge_crud_find', { entityName: ent, fields }];
const lr = (ent, extra = {}) => ['mge_crud_load_records', { rootEntity: ent, criteriaExpression: '1 = 1', ...extra }];

{
    const { fonte } = montar();
    // grupo dá Consultar na Central de Notas → CabecalhoNota liberado (controle positivo)
    assert.equal(await pode(fonte, 51, ...find('CabecalhoNota')), null);
    assert.equal(await pode(fonte, 51, ...lr('CabecalhoNota')), null);
    // Financeiro: nenhuma tela com C para o grupo 10
    assert.match(await pode(fonte, 51, ...find('Financeiro')), /não tem acesso de consulta à tela que mostra Financeiro \(TGFFIN\)/);
    // Parceiro: grupo só tem I/A (bit de C em 0)
    assert.match(await pode(fonte, 51, ...find('Parceiro')), /Parceiro \(TGFPAR\)/);
    // SUP lê tudo que tem tela
    for (const e of ['CabecalhoNota', 'Financeiro', 'Parceiro']) assert.equal(await pode(fonte, 0, ...find(e)), null, e);
    // tabela sem tela nenhuma: negada para quem não é SUP; o SUP vê tudo (decisão do dono)
    assert.match(await pode(fonte, 51, ...find('Voa')), /não aparece em nenhuma tela/);
    assert.equal(await pode(fonte, 0, ...find('Voa')), null);
    // complemento padrão: Estoque segue a tela de produtos (variação __2 dá acesso ao grupo 10)
    assert.equal(await pode(fonte, 51, ...find('Estoque')), null);
    assert.equal(await pode(fonte, 51, ...find('Produto')), null, 'variação tela__n libera a tela-pai');
    // tela adicional via TRDPCO (entityName) e tela legada
    assert.match(await pode(fonte, 51, ...find('TelaNova')), /TelaNova \(AD_TELANOVA\)/);
    assert.equal(await pode(fonte, 0, ...find('TelaNova')), null);
    assert.equal(await pode(fonte, 51, ...find('Legada')), null, 'sem linha na tela nova, vale a legada');
}
{
    const { fonte } = montar();
    // linha do usuário "0" anula o grupo; "800" manda usar o grupo (que não tem C em Parceiro)
    assert.match(await pode(fonte, 52, ...find('CabecalhoNota')), /CabecalhoNota/);
    assert.match(await pode(fonte, 52, ...find('Parceiro')), /Parceiro/);
    // grupo adicional vigente (30) libera; o vencido (31) não conta — prova: sem o 30, nega
    assert.equal(await pode(fonte, 52, ...find('Financeiro')), null);
    const s = montar({ adicionais: { 52: [[31, '2020-01-01 00:00:00.0', '2020-12-31 00:00:00.0']] } });
    assert.match(await pode(s.fonte, 52, ...find('Financeiro')), /Financeiro/);
}
{
    const { fonte } = montar();
    // usuário vencido, inexistente, sem vínculo
    assert.match(await pode(fonte, 60, ...find('CabecalhoNota')), /inativo ou com o acesso vencido/);
    assert.match(await pode(fonte, 999, ...find('CabecalhoNota')), /inativo/);
    assert.match(await pode(fonte, null, ...find('CabecalhoNota')), /não está confirmado/);
    assert.match(await pode(fonte, 51.5, ...find('CabecalhoNota')), /não está confirmado/);
    // DTLIMACESSO: hoje já venceu (Sankhya: DTLIMACESSO > agora); amanhã ainda vale; data ilegível = inativo
    const hoje = new Date(2026, 11, 8, 10);
    assert.equal(usuarioAtivo('08/12/2026', hoje), false);
    assert.equal(usuarioAtivo('2026-12-09 00:00:00.0', hoje), true);
    assert.equal(usuarioAtivo(null, hoje), true);
    assert.equal(usuarioAtivo('lixo', hoje), false);
}
{
    const { fonte, sent } = montar();
    // ligações citadas nos campos e no filtro precisam de acesso próprio
    assert.deepEqual(ligacoesCitadas({ fieldset: 'NUNOTA,Parceiro.NOMEPARC', criteriaExpression: "this.Parceiro.Cidade.NOMECID = 'A.B' AND this.DTNEG > ?" }), ['Parceiro', 'Cidade']);
    assert.deepEqual(ligacoesCitadas({ criteriaExpression: "this.OBS = 'Parceiro.NOMEPARC' AND this.VLR > 1.5" }), [], 'texto entre aspas e número não são ligação');
    assert.match(await pode(fonte, 51, ...lr('CabecalhoNota', { fieldset: 'NUNOTA,Parceiro.NOMEPARC' })), /Parceiro \(TGFPAR\)/);
    assert.match(await pode(fonte, 51, ...lr('CabecalhoNota', { criteriaExpression: 'this.Parceiro.CODCID = ?' })), /Parceiro/);
    assert.match(await pode(fonte, 51, ...find('CabecalhoNota', ['NUNOTA', 'Parceiro.NOMEPARC'])), /Parceiro/);
    assert.match(await pode(fonte, 51, 'mge_crud_find', { entityName: 'CabecalhoNota', fields: ['NUNOTA'], criterioFields: { 'Parceiro.CODPARC': 1 } }), /Parceiro/);
    assert.match(await pode(fonte, 51, ...find('CabecalhoNota', ['NaoExiste.CAMPO'])), /ligação NaoExiste/);
    // valores do criterioFields são dado, não SQL: apóstrofo ou "from" no valor não viram recusa
    assert.equal(await pode(fonte, 51, 'mge_crud_find', { entityName: 'CabecalhoNota', fields: ['NUNOTA'], criterioFields: { OBSERVACAO: "SANT'ANA" } }), null);
    assert.equal(await pode(fonte, 51, 'mge_crud_find', { entityName: 'CabecalhoNota', fields: ['NUNOTA'], criterioFields: { OBSERVACAO: 'veio from casa' } }), null);
    assert.equal(await pode(fonte, 51, ...lr('CabecalhoNota', { fieldset: 'NUNOTA,Estoque.ESTOQUE' })), null, 'ligação com acesso passa');
    // entidade com aspas/espaço nunca vai para o SQL
    const antes = sent.length;
    assert.match(await pode(fonte, 51, ...find("CabecalhoNota' OR '1'='1")), /não existe no dicionário/);
    assert.equal(sent.slice(antes).filter((q) => q.includes('OR')).length, 0, 'nome inválido não chega ao ERP');
    // nome vindo do dicionário com apóstrofo é escapado
    assert.ok(sent.some((q) => q.includes("'Nota''Estranha'")), 'apóstrofo do dicionário escapado');
    // maiúsculas diferentes não acham a instância
    assert.match(await pode(fonte, 51, ...find('cabecalhonota')), /não existe no dicionário/);
}
{
    // ferramentas: sem dados passam; desconhecida que lê dados é recusada
    const { fonte } = montar();
    assert.equal(await pode(fonte, 51, 'mge_guia', {}), null);
    assert.equal(await pode(fonte, 51, 'mge_session_status', {}), null);
    assert.match(await pode(fonte, 51, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }), /tela DbExplorer/);
    assert.match(await pode(fonte, 51, 'mge_ferramenta_nova_de_leitura', {}), /não tem checagem/);
    // resumo segue as mesmas regras do loadRecords, inclusive nas ligações do agrupamento
    assert.equal(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'CabecalhoNota', agruparPor: ['DTNEG:mes'], somar: ['VLRNOTA'] }), null);
    assert.match(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'Financeiro', somar: ['VLRDESDOB'] }), /Financeiro \(TGFFIN\)/);
    assert.match(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'CabecalhoNota', agruparPor: ['Parceiro.NOMEPARC'] }), /Parceiro \(TGFPAR\)/);
    assert.match(await pode(fonte, 51, 'mge_relatorio_gerar', { rootEntity: 'CabecalhoNota', agruparPor: ['Parceiro.NOMEPARC'] }), /Parceiro \(TGFPAR\)/);
    assert.match(await pode(fonte, 51, 'mge_relatorio_gerar', { rootEntity: 'Financeiro', somar: ['VLRDESDOB'] }), /Financeiro \(TGFFIN\)/);
}
{
    // falha ou resposta truncada da leitura de permissões = nega
    const f = montar({ falha: /FROM TDDPER/ });
    assert.match(await pode(f.fonte, 51, ...find('CabecalhoNota')), /não foi possível confirmar agora/);
    const t = montar({ truncar: true });
    assert.match(await pode(t.fonte, 51, ...find('CabecalhoNota')), /não foi possível confirmar agora/);
    assert.throws(() => linhasDaConsulta({ content: [{ type: 'text', text: '{"status":"0","statusMessage":"x"}' }] }));
    assert.throws(() => linhasDaConsulta({ content: [{ type: 'text', text: 'não é json' }] }));
}
{
    // cache: permissões do usuário valem 60 s; retirar o acesso no Sankhya passa a negar depois disso
    const e = montar();
    assert.equal(await pode(e.fonte, 51, ...find('CabecalhoNota')), null);
    const n = e.sent.length;
    assert.equal(await pode(e.fonte, 51, ...find('CabecalhoNota')), null);
    assert.equal(e.sent.length, n, 'segunda chamada dentro do prazo não consulta o ERP');
    e.db.per = e.db.per.filter((p) => p[0] !== CN);
    agora += 61 * 1000;
    assert.match(await pode(e.fonte, 51, ...find('CabecalhoNota')), /CabecalhoNota/, 'acesso retirado vale depois de 60 s');
    e.db.usuarios[51] = [51, 10, '2026-12-08 00:00:00.0'];
    agora += 61 * 1000;
    assert.match(await pode(e.fonte, 51, ...find('Estoque')), /inativo/, 'usuário vencido hoje cai na próxima leitura');
}
// ─── MCP normal (todas as ferramentas de busca) ───
{
    const DBX = 'br.com.sankhya.DbExplorer';
    const DIC = 'br.com.sankhya.core.cfg.DicionarioDados';
    const LOG = 'br.com.sankhya.core.cfg.AdministracaoServidor';
    const { fonte, db, sent } = montar();
    db.instancias.push(['Usuario', 'TSIUSU', null]);
    db.usuarios[53] = [53, 30, null];
    // grupo 10: DbExplorer e Dicionário; usuário 53 (grupo 30) só tem o Dicionário
    db.per.push([DBX, 0, 10, '200'], [DIC, 0, 10, '200'], [DIC, 0, 30, '200']);
    const mcp = (cod, name, args) => checkPerm(name, args, { codUsu: cod, fonte, canal: 'mcp' });
    // SQL livre: precisa da tela DbExplorer E de cada tabela citada
    assert.equal(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT NUNOTA FROM TGFCAB' }), null, 'controle positivo');
    assert.equal(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }), null);
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM TGFCAB C JOIN TGFFIN F ON F.NUNOTA = C.NUNOTA' }), /TGFFIN/);
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM TGFCAB WHERE CODPARC IN (SELECT CODPARC FROM TGFPAR)' }), /TGFPAR/, 'subconsulta também conta');
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: 'WITH X AS (SELECT * FROM TGFFIN) SELECT * FROM X' }), /TGFFIN/, 'CTE');
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM TGFVOA' }), /não aparece em nenhuma tela/);
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM TABLE(PKG.F())' }), /não é possível conferir/);
    // literal com "--"/"/*" não esconde tabela; q'[...]' é dúvida
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: "SELECT * FROM TGFCAB WHERE OBS <> '--' AND CODPARC IN (SELECT CODPARC FROM TGFFIN)" }), /TGFFIN/);
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: "SELECT * FROM TGFCAB WHERE OBS <> '/*' AND NUNOTA IN (SELECT NUNOTA FROM TGFFIN) AND OBS <> '*/'" }), /TGFFIN/);
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: "SELECT * FROM TGFCAB WHERE OBS <> q'[ ' ]' AND NUNOTA IN (SELECT NUNOTA FROM TGFFIN)" }), /não é possível conferir/);
    assert.equal(await mcp(0, 'mge_dbexplorer_query', { sql: "SELECT * FROM TGFCAB WHERE OBS <> q'[ ' ]'" }), null, 'SUP passa');
    assert.equal(await mcp(51, 'mge_dbexplorer_query', { sql: "SELECT * FROM TGFCAB WHERE OBS = 'FROM TGFFIN'" }), null, 'texto entre aspas não é tabela');
    assert.equal(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT NOMECAMPO FROM TDDCAM' }), null, 'tabela do dicionário: vale a tela Dicionário de Dados');
    assert.equal(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM TDDOPC' }), null, 'tabela do dicionário fora dos domínios também segue o Dicionário');
    assert.match(await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM TSIPAR' }), /TSIPAR/, 'controle: só TDD/TRD ganham o Dicionário');
    assert.match(await mcp(53, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }), /tela DbExplorer/, 'sem a tela DbExplorer');
    // SUP: tudo, inclusive tabela sem tela e SQL que não dá para conferir
    for (const sql of ['SELECT * FROM TGFVOA', 'SELECT * FROM TSIUSU', 'SELECT * FROM TABLE(PKG.F())']) assert.equal(await mcp(0, 'mge_dbexplorer_query', { sql }), null, sql);
    // ferramentas sem tabela: a tela equivalente
    assert.equal(await mcp(51, 'mge_dd_listar_campos', { tabela: 'TGFCAB' }), null);
    assert.equal(await mcp(53, 'mge_tela_listar_telas', {}), null, 'Dicionário pelo grupo serve para as ferramentas de telas');
    assert.match(await mcp(53, 'mge_kardex_gerar', {}), /Kardex/);
    assert.match(await mcp(51, 'mge_servidor_log', {}), /Administração do Servidor/);
    db.per.push([LOG, 51, 0, '200']);
    agora += 61 * 1000;
    assert.equal(await mcp(51, 'mge_servidor_log', {}), null, 'linha do próprio usuário libera');
    assert.match(await mcp(51, 'mge_kardex_gerar', {}), /Kardex/);
    assert.match(await mcp(51, 'mge_modulo_listar', {}), /Módulo Java/);
    assert.equal(await mcp(0, 'mge_modulo_listar', {}), null);
    // simular valores de nota = ler TGFCAB
    assert.equal(await mcp(51, 'mge_simular_valores_nota', {}), null);
    assert.match(await mcp(53, 'mge_simular_valores_nota', {}), /TGFCAB/);
    // segunda via: DANFE/XML segue a tela de notas; boleto, a do financeiro (51 vê notas, não o financeiro)
    for (const canal of ['mcp', 'whatsapp']) {
        const c = (cod, name) => checkPerm(name, { nuNota: 1 }, { codUsu: cod, fonte, canal });
        assert.equal(await c(51, 'mge_nota_segunda_via'), null, canal);
        assert.match(await c(51, 'mge_boleto_segunda_via'), /TGFFIN/, canal);
        assert.match(await c(53, 'mge_nota_segunda_via'), /TGFCAB/, canal);
        assert.equal(await c(0, 'mge_boleto_segunda_via'), null, `SUP ${canal}`);
    }
    // serviço genérico: só SUP
    assert.match(await mcp(51, 'mge_generic_raw_service', { serviceName: 'CRUDServiceProvider.loadRecords' }), /só pode ser usado por quem confirmou o usuário SUP/);
    assert.equal(await mcp(0, 'mge_generic_raw_service', { serviceName: 'X' }), null);
    // escrita: fora desta trava no MCP normal; no WhatsApp, recusada
    assert.equal(await mcp(51, 'mge_dd_criar_campo', {}), null);
    assert.match(await pode(fonte, 51, 'mge_dd_criar_campo', {}), /não está disponível por este canal/);
    // toda ferramenta de leitura tem regra; uma leitura nova sem regra seria recusada (não passa calada)
    for (const t of READ_TOOLS) assert.doesNotMatch(String(await mcp(0, t, { sql: 'SELECT 1 FROM DUAL', entityName: 'CabecalhoNota', rootEntity: 'CabecalhoNota', fields: ['NUNOTA'] })), /não tem checagem/, t);
    READ_TOOLS.add('mge_ferramenta_nova_de_leitura');
    assert.match(await mcp(51, 'mge_ferramenta_nova_de_leitura', {}), /não tem checagem/);
    READ_TOOLS.delete('mge_ferramenta_nova_de_leitura');
    // sem vínculo no MCP normal: orienta a confirmar no portal
    assert.match(await mcp(null, 'mge_crud_find', { entityName: 'CabecalhoNota', fields: ['NUNOTA'] }), /portal snkia e confirme o usuário do Sankhya/);
    assert.match(await mcp(null, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }), /confirme o usuário do Sankhya/);
    assert.equal(await mcp(null, 'mge_guia', {}), null, 'guia não lê dados');
    // o nome de tabela tirado do SQL vai entre aspas para as consultas de permissão
    await mcp(51, 'mge_dbexplorer_query', { sql: 'SELECT * FROM "TGFCAB\'X"' });
    assert.ok(!sent.some((q) => /TGFCAB'X/.test(q) && !/TGFCAB''X/.test(q)), 'nome estranho não quebra o SQL interno');
}
{
    // subconsultas no critério do crud (brecha vista na Zapi, 18/12/2026): a tabela da subconsulta
    // segue a mesma regra de tabela; apelido da subconsulta (P.CODPARC) não é ligação
    const { fonte } = montar();
    const crit = (c) => lr('CabecalhoNota', { criteriaExpression: c });
    const semApelido = "this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')";
    const comApelido = "this.CODPARC IN (SELECT P.CODPARC FROM TGFPAR P WHERE P.TIPPESSOA = 'J')";
    // usuário 51 (grupo 10) não tem Consultar em Parceiro: RECUSADO pela tabela, nos dois jeitos
    assert.match(await pode(fonte, 51, ...crit(semApelido)), /RECUSADO.*TGFPAR/s, 'subconsulta sem apelido');
    assert.match(await pode(fonte, 51, ...crit(comApelido)), /RECUSADO.*TGFPAR/s, 'subconsulta com apelido');
    assert.doesNotMatch(String(await pode(fonte, 51, ...crit(comApelido))), /ligação P\b/, 'apelido não é ligação');
    assert.match(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'CabecalhoNota', criteriaExpression: 'EXISTS (SELECT 1 FROM TGFFIN F WHERE F.NUNOTA = this.NUNOTA)' }), /TGFFIN/);
    assert.match(await pode(fonte, 51, 'mge_crud_find', { entityName: 'CabecalhoNota', fields: ['NUNOTA'], filtroPersonalizado: 'this.CODPARC IN (SELECT CODPARC FROM TGFPAR)' }), /TGFPAR/);
    assert.match(await pode(fonte, 51, ...crit('this.CODPARC IN (SELECT CODPARC FROM TGFVOA)')), /não aparece em nenhuma tela/);
    // subconsulta aninhada e por JOIN também contam
    assert.match(await pode(fonte, 51, ...crit('this.NUNOTA IN (SELECT I.NUNOTA FROM TGFPRO I WHERE I.CODPROD IN (SELECT CODPROD FROM TGFFIN))')), /TGFFIN/);
    // com permissão, a subconsulta com apelido passa (controle positivo)
    assert.equal(await pode(fonte, 51, ...crit('EXISTS (SELECT 1 FROM TGFPRO P WHERE P.CODPROD = this.CODPROD) AND this.CODEMP = ?')), null);
    assert.equal(await pode(fonte, 51, ...crit("this.OBS = 'SELECT X FROM TGFFIN' AND this.DTNEG > ?")), null, 'texto entre aspas não é tabela');
    assert.equal(await pode(fonte, 51, ...crit('EXTRACT(YEAR FROM this.DTNEG) = ?')), null, 'FROM do EXTRACT não é tabela');
    // o que não dá para conferir: recusa (SUP passa)
    assert.match(await pode(fonte, 51, ...crit('this.X IN (SELECT C FROM TABLE(PKG.F()))')), /não é possível conferir as permissões da subconsulta/);
    // SUP vê tudo, inclusive pelo WhatsApp
    for (const c of [semApelido, comApelido, 'this.CODPARC IN (SELECT CODPARC FROM TGFVOA)', 'this.X IN (SELECT C FROM TABLE(PKG.F()))']) assert.equal(await pode(fonte, 0, ...crit(c)), null, c);
    // a ligação escrita como Parceiro.CAMPO (o MCP traduz para subconsulta) continua conferida como antes
    assert.match(await pode(fonte, 51, ...crit("Parceiro.TIPPESSOA = 'J'")), /Parceiro \(TGFPAR\)/);
    assert.match(await pode(fonte, 51, ...crit("this.Parceiro.TIPPESSOA = 'J'")), /Parceiro \(TGFPAR\)/);
    assert.equal(await pode(fonte, 0, ...crit("Parceiro.TIPPESSOA = 'J'")), null);
    // ligacoesCitadas: o que está dentro da subconsulta não é ligação; o que está fora, é
    assert.deepEqual(ligacoesCitadas({ criteriaExpression: `${comApelido} AND this.Parceiro.ATIVO = 'S'` }), ['Parceiro']);
    assert.deepEqual(ligacoesCitadas({ criteriaExpression: comApelido }), []);
    // parênteses sem fechar: nada é cortado (o apelido volta a contar como ligação e é recusado)
    assert.deepEqual(ligacoesCitadas({ criteriaExpression: 'this.CODPARC IN (SELECT P.CODPARC FROM TGFPAR P' }), ['P']);
    // comentário com "(" não esconde ligação fora da subconsulta
    assert.deepEqual(ligacoesCitadas({ criteriaExpression: '(SELECT 1 /* ( */ FROM DUAL) = 1 OR this.Parceiro.X = 1' }), ['Parceiro']);
    // literal com "--" ou "/*" não esconde a subconsulta (revisão do item 5): o Oracle lê o literal
    // inteiro e roda a subconsulta, então a trava também tem de ler
    const escondidas = [
        "this.OBSERVACAO <> '--' AND this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')",
        "this.OBSERVACAO <> '/*' AND this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J') AND this.OBSERVACAO <> '*/'",
        "this.OBSERVACAO <> 'a''--' AND this.CODPARC IN (SELECT P.CODPARC FROM TGFPAR P)",
    ];
    for (const c of escondidas) {
        assert.match(await pode(fonte, 51, ...crit(c)), /RECUSADO.*TGFPAR/s, c);
        assert.match(await checkPerm('mge_crud_resumir', { rootEntity: 'CabecalhoNota', criteriaExpression: c }, { codUsu: 51, fonte, canal: 'whatsapp' }), /RECUSADO.*TGFPAR/s, `whatsapp: ${c}`);
        assert.equal(await pode(fonte, 0, ...crit(c)), null, `SUP: ${c}`);
    }
    // aspas alternativas do Oracle (q'[...]') e literal/comentário sem fechar: dúvida, recusa (SUP passa)
    for (const c of [
        "this.OBSERVACAO <> q'[ ' ]' AND this.CODPARC IN (SELECT CODPARC FROM TGFPAR)",
        "this.OBSERVACAO <> Q'{x}' AND this.CODEMP = 1",
        "this.OBSERVACAO <> nq'!x!' AND this.CODEMP = 1",
        "this.CODEMP = 1 AND this.OBS = 'sem fechar",
        'this.CODEMP = 1 /* sem fechar',
    ]) {
        assert.match(await pode(fonte, 51, ...crit(c)), /RECUSADO/, c);
        assert.equal(await pode(fonte, 0, ...crit(c)), null, `SUP: ${c}`);
    }
    // controle positivo: literal com -- e /* numa subconsulta permitida, e literal N'...' comum
    assert.equal(await pode(fonte, 51, ...crit("this.OBS <> '--' AND EXISTS (SELECT 1 FROM TGFPRO P WHERE P.DESCRPROD <> '/*' AND P.CODPROD = this.CODPROD)")), null);
    assert.equal(await pode(fonte, 51, ...crit("this.OBS = N'texto' -- comentário de verdade")), null);
    // identificador entre aspas duplas com "--", "/*" ou ' não esconde a ligação (revisão do item 5):
    // a tradução (predicadosDeLigacao) pula o "..." inteiro e transforma a ligação em subconsulta, então
    // a trava tem de ver a mesma ligação
    for (const q of ['"--"', '"\'"', '"/*"', '"a""--"']) {
        const c = `XMLELEMENT(${q}, 1) IS NOT NULL AND Parceiro.TIPPESSOA = 'J'`;
        assert.deepEqual(ligacoesCitadas({ criteriaExpression: c }), ['Parceiro'], c);
        assert.match(await pode(fonte, 51, ...crit(c)), /RECUSADO.*Parceiro \(TGFPAR\)/s, c);
        assert.match(await checkPerm('mge_crud_resumir', { rootEntity: 'CabecalhoNota', criteriaExpression: c }, { codUsu: 51, fonte, canal: 'whatsapp' }), /RECUSADO.*Parceiro \(TGFPAR\)/s, `whatsapp: ${c}`);
        assert.equal(await pode(fonte, 0, ...crit(c)), null, `SUP: ${c}`);
    }
    // "--" entre aspas duplas antes de subconsulta escrita pela pessoa: a tabela dela é conferida
    assert.match(await pode(fonte, 51, ...crit('XMLELEMENT("--", 1) IS NOT NULL AND this.CODPARC IN (SELECT P.CODPARC FROM TGFPAR P)')), /RECUSADO.*TGFPAR/s);
    assert.deepEqual(ligacoesCitadas({ criteriaExpression: 'XMLELEMENT("/*", 1) IS NOT NULL AND this.CODPARC IN (SELECT P.CODPARC FROM TGFPAR P)' }), []);
}
console.log('perm-guard: ok');
