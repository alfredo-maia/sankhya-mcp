// Trava de permissões do Sankhya no gateway (core/perm-guard.js + core/sankhya-perm-source.js).
// ERP falso que responde às consultas de dicionário e permissões; cada regra tem um caso que
// libera (controle positivo) e outro que nega. Fuso do Brasil: datas sem hora são do calendário.
process.env.TZ = 'America/Sao_Paulo';
import assert from 'node:assert/strict';
import { checkPerm, ligacoesCitadas } from '../core/perm-guard.js';
import { criarFontePermissoes, linhasDaConsulta } from '../core/sankhya-perm-source.js';
import { usuarioAtivo } from '../core/sankhya-perm.js';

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
    // tabela sem tela nenhuma: negada até para o SUP
    assert.match(await pode(fonte, 0, ...find('Voa')), /não aparece em nenhuma tela/);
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
    assert.match(await pode(fonte, 51, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }), /não tem checagem de permissão/);
    assert.match(await pode(fonte, 51, 'mge_kardex_gerar', { codProd: 1 }), /não tem checagem/);
    // resumo segue as mesmas regras do loadRecords, inclusive nas ligações do agrupamento
    assert.equal(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'CabecalhoNota', agruparPor: ['DTNEG:mes'], somar: ['VLRNOTA'] }), null);
    assert.match(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'Financeiro', somar: ['VLRDESDOB'] }), /Financeiro \(TGFFIN\)/);
    assert.match(await pode(fonte, 51, 'mge_crud_resumir', { rootEntity: 'CabecalhoNota', agruparPor: ['Parceiro.NOMEPARC'] }), /Parceiro \(TGFPAR\)/);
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
console.log('perm-guard: ok');
