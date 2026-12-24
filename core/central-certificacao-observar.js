// Observação da Central de Certificações (issue #161): depois que a resposta já saiu, calcula quais
// tabelas da consulta seriam filtradas para a pessoa e devolve um resumo para a auditoria.
// Não vê a resposta, não a altera e nunca lança: erro ou demora vira 'nao-conferido'.
import { tabelasFiltradas } from './central-certificacao.js';
import { tabelasDoSql } from './sql-tables.js';
import { ligacoesCitadas, tabelasNoCriterio } from './perm-guard.js';

const ENTITY_ARG = { mge_crud_find: 'entityName', mge_crud_load_records: 'rootEntity', mge_crud_resumir: 'rootEntity', mge_relatorio_gerar: 'rootEntity' };
export const LIMITE_MS = 5000;

/** A ferramenta lê linhas de tabelas de negócio pelo SQL ou pelo cadastro. */
export const observavel = (name) => name === 'mge_dbexplorer_query' || Object.hasOwn(ENTITY_ARG, name);

/** Tabelas da chamada, por modo de cálculo; motivo = não deu para interpretar. */
async function tabelasDaChamada(name, args, tabelaDaEntidade) {
    if (name === 'mge_dbexplorer_query') {
        const { tabelas, duvida } = tabelasDoSql(args?.sql);
        return duvida ? { motivo: 'sql-nao-interpretado' } : { cadastro: [], sql: tabelas };
    }
    const sub = tabelasNoCriterio(args);
    if (sub.duvida) return { motivo: 'subconsulta-nao-interpretada' };
    const cadastro = [];
    for (const ent of new Set([String(args?.[ENTITY_ARG[name]] ?? ''), ...ligacoesCitadas(args)])) {
        const t = await tabelaDaEntidade(ent);
        if (!t) return { motivo: 'entidade-nao-encontrada' };
        cadastro.push(t);
    }
    return { cadastro, sql: sub.tabelas };
}

async function calcular({ name, args, codUsu, fonte, tabelaDaEntidade }) {
    const usuario = await codUsu();
    if (!Number.isInteger(usuario)) return { status: 'nao-conferido', motivo: 'sem-usuario-confirmado' };
    const regras = usuario === 0 ? [] : await fonte.regras(usuario);
    if (!regras.length) return { status: 'sem-regra', codUsu: usuario };
    const par = await fonte.parametros();
    const base = { codUsu: usuario, ...(par.versao ? { versao: par.versao } : {}) };
    if (!par.variante) return { status: 'nao-conferido', motivo: 'versao-nao-confirmada', ...base };
    const t = await tabelasDaChamada(name, args, tabelaDaEntidade);
    if (t.motivo) return { status: 'nao-conferido', motivo: t.motivo, ...base };
    const o = { variante: par.variante, composta: par.composta };
    const juntas = new Map();
    for (const f of [...tabelasFiltradas(t.cadastro, regras, { ...o, modo: 'cadastro' }), ...tabelasFiltradas(t.sql, regras, { ...o, modo: 'sql' })]) {
        juntas.set(f.tabela, [...new Set([...(juntas.get(f.tabela) ?? []), ...f.instancias])]);
    }
    const tabelas = [...juntas].map(([tabela, instancias]) => ({ tabela, instancias }));
    return tabelas.length ? { status: 'filtraria', ...base, tabelas } : { status: 'sem-regra', ...base };
}

/**
 * @param {{name:string, args:object, codUsu:()=>Promise<number|null>|number|null, limiteMs?:number,
 *   fonte:{regras:Function, parametros:Function}, tabelaDaEntidade:(e:string)=>Promise<string|null>}} o
 */
export async function observarCentral({ limiteMs = LIMITE_MS, ...o }) {
    const t0 = Date.now();
    let timer;
    try {
        const r = await Promise.race([
            calcular(o),
            new Promise((ok) => { timer = setTimeout(() => ok({ status: 'nao-conferido', motivo: 'tempo-esgotado' }), limiteMs); }),
        ]);
        return { ...r, ms: Date.now() - t0 };
    } catch {
        return { status: 'nao-conferido', motivo: 'falha-na-leitura', ms: Date.now() - t0 };
    } finally {
        clearTimeout(timer);
    }
}
