// Tool: mge_crud_resumir — totais, contagens e rankings sobre TODOS os registros de um filtro,
// lidos em blocos pelo loadRecords (sem o corte de 500 linhas). Ver core/crud-paging.js.
import { callXml, errorResult, jsonResult } from "../core/http.js";
import { smartQuery } from "../core/relay.js";
import { resumir, validarResumo } from "../core/crud-paging.js";

const NOME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const rowsOf = (d) => (Array.isArray(d?.responseBody?.rows) ? d.responseBody.rows : []);

/** Chave primária da tabela da entidade (Oracle ou SQL Server) e se a 1ª coluna é numérica (TDDCAM). */
export async function chaveDaEntidade(entidade, query = smartQuery, dbType = process.env.SANKHYA_DB_TYPE) {
    if (!NOME.test(entidade)) return { campos: [], numerica: false };
    const tab = rowsOf(await query(`SELECT NOMETAB FROM TDDINS WHERE NOMEINSTANCIA = '${entidade}'`))[0]?.[0];
    if (!tab || !/^[A-Z][A-Z0-9_$#]{0,29}$/.test(String(tab).toUpperCase())) return { campos: [], numerica: false };
    const t = String(tab).toUpperCase();
    const oracle = `SELECT C.COLUMN_NAME FROM USER_CONSTRAINTS K INNER JOIN USER_CONS_COLUMNS C ON (C.CONSTRAINT_NAME = K.CONSTRAINT_NAME) WHERE K.CONSTRAINT_TYPE = 'P' AND K.TABLE_NAME = '${t}' ORDER BY C.POSITION`;
    const sqlserver = `SELECT KU.COLUMN_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS TC INNER JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE KU ON (KU.CONSTRAINT_NAME = TC.CONSTRAINT_NAME AND KU.TABLE_NAME = TC.TABLE_NAME) WHERE TC.CONSTRAINT_TYPE = 'PRIMARY KEY' AND TC.TABLE_NAME = '${t}' ORDER BY KU.ORDINAL_POSITION`;
    const ordem = dbType === 'sqlserver' ? [sqlserver, oracle] : dbType === 'oracle' ? [oracle] : [oracle, sqlserver];
    let campos = [];
    for (const sql of ordem) {
        try { campos = rowsOf(await query(sql)).map((r) => String(r[0]).toUpperCase()); } catch { campos = []; }
        if (campos.length) break;
    }
    // a leitura em blocos encadeia pela 1ª coluna da chave quando ela é numérica
    let numerica = false;
    if (campos.length >= 1) {
        const tipo = rowsOf(await query(`SELECT TIPCAMPO FROM TDDCAM WHERE NOMETAB = '${t}' AND NOMECAMPO = '${campos[0]}'`))[0]?.[0];
        numerica = tipo === 'I' || tipo === 'F';
    }
    return { campos, numerica };
}

export default [
  {
    definition: {
    name: "mge_crud_resumir",
    description: "Totais, contagens e rankings sobre TODOS os registros de um filtro (CRUDServiceProvider.loadRecords em blocos, sem o corte de 500 linhas). Use SEMPRE que a pergunta pedir soma, total, quantidade, média ou ranking (ex.: faturamento do mês, vendas por vendedor, top clientes, notas por dia). Devolve só os grupos e totais, nunca as linhas. Agrupe por campos da entidade, por ligação (Parceiro.NOMEPARC) ou por data recortada (DTNEG:mes, DTNEG:dia, DTNEG:ano). Se o resultado vier com completo=false, diga ao usuário que é parcial.",
    inputSchema: {
        type: "object",
        properties: {
            rootEntity: { type: "string", description: "Entidade raiz (ex.: CabecalhoNota, Financeiro, ItemNota)" },
            criteriaExpression: { type: "string", description: "Filtro com placeholders '?' (ex.: this.DTNEG >= ? AND this.DTNEG < ? AND this.TIPMOV = 'V'). Campo de ligação SEMPRE com this.: this.Ligacao.CAMPO (ex.: this.Parceiro.TIPPESSOA = 'J'), nunca Parceiro.TIPPESSOA. Padrão: todos." },
            parameters: { type: "array", items: { type: "object", properties: { type: { type: "string" }, value: {} } }, description: "Parâmetros dos '?' (type I, S, F, D)" },
            agruparPor: { type: "array", items: { type: "string" }, description: "Até 4: CAMPO, Ligacao.CAMPO ou CAMPO:dia|mes|ano. Vazio = só totais." },
            somar: { type: "array", items: { type: "string" }, description: "Até 6 campos numéricos para somar (ex.: VLRNOTA)" },
            ordenarPor: { type: "string", description: "'contagem' ou um campo de somar (padrão: o primeiro de somar). Maior primeiro." },
            limite: { type: "integer", description: "Quantos grupos devolver (padrão 30, máximo 300)" },
            maxRegistros: { type: "integer", description: "Teto de registros lidos (padrão 100000, máximo 300000)" }
        },
        required: ["rootEntity"]
    }
},
    handler: async (args) => {
    const a = validarResumo(args);
    if (a.erro) return errorResult(a.erro);
    try {
        const out = await resumir(a, {
            chave: (ent) => chaveDaEntidade(ent),
            loadRecords: async (xml) => (await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" })).data,
        });
        return jsonResult(out);
    } catch (e) {
        return errorResult(`Resumo não concluído: ${e.message}`);
    }
    }
  }
];
