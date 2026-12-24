// Bloqueio de tabelas sensíveis por credencial (ex.: o token do assistente no WhatsApp).
//
// O portal devolve `blockedTables` no resolve (lista de nomes de tabela; "TFP*" = prefixo).
// Com a lista presente, o gateway recusa qualquer chamada que:
//   - cite uma tabela bloqueada em algum argumento de texto (SQL do dbexplorer, expressão de
//     critério do loadRecords etc.), comparando palavra por palavra, sem diferenciar maiúsculas;
//   - use, no crud.find / loadRecords, uma ENTIDADE cuja tabela (TDDINS) seja bloqueada.
// Na dúvida (não deu para descobrir a tabela da entidade), recusa.

const WORD = /[A-Za-z_][A-Za-z0-9_$#]*/g;

/** Normaliza a lista do portal: maiúsculas, sem vazios; "X*" vira prefixo. */
export function compileBlocked(list) {
    if (!Array.isArray(list) || list.length === 0) return null;
    const exact = new Set();
    const prefixes = [];
    for (const raw of list) {
        const t = String(raw ?? '').trim().toUpperCase();
        if (!t) continue;
        if (t.endsWith('*')) { if (t.length > 1) prefixes.push(t.slice(0, -1)); } else exact.add(t);
    }
    if (exact.size === 0 && prefixes.length === 0) return null;
    return { exact, prefixes, list: [...exact, ...prefixes.map((p) => `${p}*`)] };
}

export function isBlockedTable(name, compiled) {
    if (!compiled) return false;
    const t = String(name ?? '').toUpperCase();
    return compiled.exact.has(t) || compiled.prefixes.some((p) => t.startsWith(p));
}

/** Primeira tabela bloqueada citada em algum texto dos argumentos (ou null). */
export function blockedTableIn(args, compiled) {
    if (!compiled) return null;
    const texts = [];
    (function walk(v) {
        if (typeof v === 'string') texts.push(v);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    })(args);
    for (const text of texts) {
        for (const w of text.match(WORD) ?? []) if (isBlockedTable(w, compiled)) return w.toUpperCase();
    }
    return null;
}

const ENTITY_ARG = { mge_crud_find: 'entityName', mge_crud_load_records: 'rootEntity', mge_crud_resumir: 'rootEntity', mge_relatorio_gerar: 'rootEntity' };
/** Ferramentas que leem tabelas fixas (sem entidade no argumento). */
const TABELAS_DA_FERRAMENTA = Object.freeze({
    mge_nota_segunda_via: ['TGFCAB', 'TGFNFE'],
    mge_boleto_segunda_via: ['TGFFIN'],
    mge_modulo_baixar_jar: ['TSIJAR'],
    mge_modulo_descompilar_jar: ['TSIJAR'],
    mge_modulo_ler_classe: ['TSIJAR'],
    mge_modulo_buscar_codigo: ['TSIJAR'],
    mge_certificacao_regras: ['TGFREG', 'TGFITR', 'TGFCER'],
});

/**
 * Decide se a chamada pode seguir.
 * @param tableOfEntity async (entidade) => nome da tabela | null (consulta TDDINS no ERP)
 * @returns null (pode) | texto da recusa
 */
export async function checkBlocked(name, args, compiled, { tableOfEntity } = {}) {
    if (!compiled) return null;
    const hit = blockedTableIn(args, compiled);
    if (hit) return refusal(hit);
    const fixa = TABELAS_DA_FERRAMENTA[name];
    if (fixa) for (const t of fixa) if (isBlockedTable(t, compiled)) return refusal(t);
    const argName = ENTITY_ARG[name];
    if (argName) {
        const entity = String(args?.[argName] ?? '');
        if (!/^[A-Za-z0-9_]+$/.test(entity)) return refusal(entity || '(entidade vazia)');
        let table = null;
        try { table = tableOfEntity ? await tableOfEntity(entity) : null; } catch { table = null; }
        if (!table) return `Consulta recusada: não foi possível confirmar a tabela da entidade ${entity}, e este acesso tem tabelas protegidas.`;
        if (isBlockedTable(table, compiled)) return refusal(`${entity} (${table})`);
    }
    return null;
}

function refusal(what) {
    return `Consulta recusada: ${what} é uma tabela protegida neste acesso (dados sensíveis, como usuários, folha de pagamento, contas bancárias e parâmetros do sistema). Diga ao usuário que essa informação não pode ser consultada por aqui.`;
}

/** Cria a busca entidade → tabela usando a ferramenta de consulta do próprio cliente, com cache. */
export function entityTableLookup(callQuery) {
    const cache = new Map();
    return async (entity) => {
        // Nome de entidade do Sankhya: só letras, números e "_". Qualquer outra coisa (aspas,
        // espaço, parênteses) iria para dentro do SQL abaixo: recusa sem consultar.
        if (!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(String(entity ?? ''))) return null;
        const key = entity.toUpperCase();
        if (cache.has(key)) return cache.get(key);
        const res = await callQuery(`SELECT NOMETAB FROM TDDINS WHERE NOMEINSTANCIA = '${entity}'`);
        const text = (res?.content ?? []).map((c) => c.text ?? '').join('\n');
        const m = /"rows"\s*:\s*\[\s*\[\s*"([A-Za-z0-9_]+)"/.exec(text);
        const table = m ? m[1].toUpperCase() : null;
        if (table) cache.set(key, table);
        return table;
    };
}
