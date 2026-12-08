// Tools: mge_dbexplorer_query, mge_crud_find, mge_crud_load_records
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callJson, callXml, jsonResult } from "../core/http.js";
import { smartQuery } from "../core/relay.js";
import { LIMITES, avisoDeCorte, camposDe, chaveNumerica, lerResposta, lerTudo, montarDataSet, resumir } from "../core/crud-paginacao.js";

// Envia um <serviceRequest> do loadRecords e devolve o XML da resposta.
const chamarLoadRecords = async (xml) => String((await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" })).data ?? "");
// Consulta interna (conta de serviço) para achar a chave primária da tabela da entidade.
const consultaInterna = async (sql) => ({ rows: (await smartQuery(sql))?.responseBody?.rows ?? [] });
const dbTypeAtual = () => (process.env.SANKHYA_DB_TYPE === "sqlserver" ? "sqlserver" : "oracle");
// Resultado com o aviso de corte do Sankhya, quando houver (texto à parte, antes do XML).
function comAviso(data) {
    const aviso = avisoDeCorte(data);
    const r = jsonResult(data);
    return aviso ? { ...r, content: [{ type: "text", text: aviso }, ...r.content] } : r;
}

export default [
  {
    definition: {
    name: "mge_dbexplorer_query",
    description: "Executa consultas SQL no banco (apenas SELECT). Roteia entre a acao interna McpRelayAction e o DbExplorerSP.executeQuery direto conforme SANKHYA_QUERY_STRATEGY (auto|relay|direct), com fallback transparente. O retorno indica o caminho usado em __via.",
    inputSchema: {
        type: "object",
        properties: {
            sql: { type: "string", description: "Query SQL SELECT" }
        },
        required: ["sql"]
    }
},
    handler: async (args) => {
    const data = await smartQuery(args.sql);
    return jsonResult(data);
    }
  },
  {
    definition: {
    name: "mge_crud_find",
    description: "Consulta entidades do Sankhya (ex: Excecao, Produto, Parceiro) via crud.find (XML).",
    inputSchema: {
        type: "object",
        properties: {
            entityName: { type: "string", description: "Nome da entidade (ex: Excecao, Produto)" },
            criterioFields: { type: "object", description: "Dicionário de campo:valor para o critério (ex: {CODPROD: 20877, NUTAB: 807})" },
            filtroPersonalizado: { type: "string", description: "Expressão SQL de filtro adicional (opcional)" },
            fields: { type: "array", items: { type: "string" }, description: "Lista de campos a retornar" }
        },
        required: ["entityName", "fields"]
    }
},
    handler: async (args) => {
    const criterioAttrs = Object.entries(args.criterioFields || {})
        .map(([k, v]) => `nome="${xmlEscape(k)}" valor="${xmlEscape(v)}"`)
        .join(" ");
    const fieldsXml = (args.fields || []).map(f => `<field name="${xmlEscape(f)}"/>`).join("");
    const filtroXml = args.filtroPersonalizado
        ? `<filtroPersonalizado><expression>${xmlEscape(args.filtroPersonalizado)}</expression></filtroPersonalizado>`
        : "";
    const criterioXml = filtroXml
        ? `<criterio ${criterioAttrs}>${filtroXml}</criterio>`
        : `<criterio ${criterioAttrs}/>`;
    const xml = `<serviceRequest serviceName="crud.find"><requestBody><entity name="${xmlEscape(args.entityName)}">${criterioXml}<fields>${fieldsXml}</fields></entity><clientEventList/></requestBody></serviceRequest>`;
    const result = await callXml("crud.find", xml, { module: "mge" });
    return comAviso(result.data);
    }
  },
  {
    definition: {
    name: "mge_crud_load_records",
    description: "Carrega registros avançados com dataSet via CRUDServiceProvider.loadRecords (XML). Suporta join com fieldset e critérios parametrizados.",
    inputSchema: {
        type: "object",
        properties: {
            rootEntity: { type: "string", description: "Entidade raiz (ex: Custo, RateioRecDesp)" },
            fieldset: { type: "string", description: "Lista de campos separados por vírgula ou * (default: *)" },
            criteriaExpression: { type: "string", description: "Expressão de critério com placeholders '?' (ex: this.CODPROD = ?)" },
            parameters: {
                type: "array",
                items: {
                    type: "object",
                    properties: {
                        type: { type: "string", description: "Tipo do parâmetro: I (inteiro), S (texto), F (decimal), D (data), N (numérico), H (data/hora)" },
                        value: { description: "Valor do parâmetro" }
                    }
                },
                description: "Parâmetros posicionais para os '?' da expressão"
            },
            pagina: { type: "integer", minimum: 0, description: "Página de 50 linhas (0, 1, 2...). Use junto com ordenarPor para a ordem não mudar entre as páginas. A resposta diz se há mais (temMais)." },
            ordenarPor: { type: "string", description: "Campo da entidade para ordenar (ex.: NUNOTA). Recomendado com pagina." },
            todas: { type: "boolean", description: "true = o MCP percorre todas as páginas e devolve tudo (até maxLinhas). Para somas, contagens e rankings prefira mge_crud_resumir." },
            maxLinhas: { type: "integer", minimum: 1, maximum: 5000, description: "Com todas=true: máximo de linhas devolvidas (padrão 1000, máx. 5000)." }
        },
        required: ["rootEntity", "criteriaExpression"]
    }
},
    handler: async (args) => {
    if (args.pagina !== undefined || args.todas) {
        const campos = args.fieldset && args.fieldset.trim() !== "*" ? camposDe(args.fieldset) : [];
        if (args.ordenarPor && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(args.ordenarPor)) throw new Error("ordenarPor: informe só o nome de um campo da entidade.");
        if (args.todas) {
            const max = Math.min(Number(args.maxLinhas) || 1000, LIMITES.linhasDevolvidas);
            const chave = await chaveNumerica(args.rootEntity, { consulta: consultaInterna, dbType: dbTypeAtual() });
            const r = await lerTudo({ rootEntity: args.rootEntity, campos, criteriaExpression: args.criteriaExpression, parameters: args.parameters, ordenarPor: args.ordenarPor, chave, maxLinhas: max + 1 }, chamarLoadRecords);
            const cortado = r.linhas.length > max;
            return jsonResult({
                entidade: args.rootEntity, campos: r.campos, linhas: r.linhas.slice(0, max), quantidade: Math.min(r.linhas.length, max),
                completo: r.completo && !cortado, chamadas: r.chamadas, modo: r.modo,
                ...(r.completo && !cortado ? {} : { aviso: `Resultado parcial (${cortado ? `mais de ${max} linhas` : r.motivo}). Para totais e rankings use mge_crud_resumir; para ver mais, filtre melhor ou aumente maxLinhas (máx. ${LIMITES.linhasDevolvidas}).` }),
            });
        }
        const xml = montarDataSet({ rootEntity: args.rootEntity, campos, criteriaExpression: args.criteriaExpression, parameters: args.parameters ?? [], offsetPage: args.pagina, orderBy: args.ordenarPor ? `this.${args.ordenarPor}` : null });
        const r = lerResposta(await chamarLoadRecords(xml));
        return jsonResult({ entidade: args.rootEntity, pagina: args.pagina, campos: r.campos, linhas: r.linhas, quantidade: r.linhas.length, temMais: r.temMais,
            ...(r.temMais ? { proximaPagina: args.pagina + 1 } : {}) });
    }
    const paramsXml = (args.parameters || [])
        .map(p => `<parameter type="${xmlEscape(p.type || "S")}">${xmlEscape(p.value)}</parameter>`)
        .join("");
    const xml = `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet rootEntity="${xmlEscape(args.rootEntity)}"><entity><fieldset list="${xmlEscape(args.fieldset || "*")}"/></entity><criteria>${paramsXml}<expression>${xmlEscape(args.criteriaExpression)}</expression></criteria></dataSet><clientEventList/></requestBody></serviceRequest>`;
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return comAviso(result.data);
    }
  },
  {
    definition: {
    name: "mge_crud_resumir",
    description: "Totais, contagens e rankings sobre TODOS os registros que o filtro pede (sem o corte de 500 linhas do Sankhya). O MCP percorre os dados no servidor pelo loadRecords (blocos pela chave primária ou páginas de 50) e devolve só o resultado agrupado. Use sempre que a pergunta pedir soma, total, quantidade, média ou ranking. Ex.: faturamento por UF no mês = rootEntity CabecalhoNota, criteriaExpression com DTNEG e TIPMOV, agruparPor ['Parceiro.Cidade.UF.UF'] (ou o campo direto), somar ['VLRNOTA']. Campos de ligação usam ponto (Parceiro.NOMEPARC).",
    inputSchema: {
        type: "object",
        properties: {
            rootEntity: { type: "string", description: "Entidade raiz (ex.: CabecalhoNota, Financeiro, ItemNota)" },
            criteriaExpression: { type: "string", description: "Filtro com placeholders '?' (ex.: this.DTNEG >= ? AND this.DTNEG < ?)" },
            parameters: {
                type: "array",
                items: { type: "object", properties: { type: { type: "string", description: "I, S, F, D, N ou H" }, value: { description: "Valor" } } },
                description: "Parâmetros posicionais para os '?'"
            },
            agruparPor: { type: "array", items: { type: "string" }, description: "Campos de agrupamento (vazio = um total só). Aceita ligação: Parceiro.NOMEPARC" },
            somar: { type: "array", items: { type: "string" }, description: "Campos numéricos a somar (ex.: VLRNOTA)" },
            ordenarPor: { type: "string", description: "Ordem dos grupos: '<campo somado> desc', 'contagem desc' ou '<campo de grupo> asc'. Padrão: primeiro campo somado, desc." },
            limite: { type: "integer", minimum: 1, maximum: 500, description: "Quantos grupos devolver (padrão 50)" }
        },
        required: ["rootEntity", "criteriaExpression"]
    }
},
    handler: async (args) => {
    const agruparPor = camposDe(args.agruparPor ?? []);
    const somar = camposDe(args.somar ?? []);
    if (agruparPor.length + somar.length > 20) throw new Error("No máximo 20 campos entre agruparPor e somar.");
    const chave = await chaveNumerica(args.rootEntity, { consulta: consultaInterna, dbType: dbTypeAtual() });
    const r = await lerTudo({ rootEntity: args.rootEntity, campos: [...agruparPor, ...somar], criteriaExpression: args.criteriaExpression, parameters: args.parameters, chave }, chamarLoadRecords);
    const res = resumir(r, { agruparPor, somar, ordenarPor: args.ordenarPor, limite: args.limite });
    return jsonResult({
        entidade: args.rootEntity, registrosLidos: r.linhas.length, completo: r.completo, chamadas: r.chamadas, modo: r.modo,
        ...(r.completo ? {} : { aviso: `Resultado PARCIAL: ${r.motivo}. Diga isso ao usuário e sugira um filtro menor (período, empresa).` }),
        ...res,
    });
    }
  }
];
