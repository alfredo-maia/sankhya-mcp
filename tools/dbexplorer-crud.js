// Tools: mge_dbexplorer_query, mge_crud_find, mge_crud_load_records
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callJson, callXml, jsonResult } from "../core/http.js";
import { smartQuery } from "../core/relay.js";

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
    return jsonResult(result.data);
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
            }
        },
        required: ["rootEntity", "criteriaExpression"]
    }
},
    handler: async (args) => {
    const paramsXml = (args.parameters || [])
        .map(p => `<parameter type="${xmlEscape(p.type || "S")}">${xmlEscape(p.value)}</parameter>`)
        .join("");
    const xml = `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet rootEntity="${xmlEscape(args.rootEntity)}"><entity><fieldset list="${xmlEscape(args.fieldset || "*")}"/></entity><criteria>${paramsXml}<expression>${xmlEscape(args.criteriaExpression)}</expression></criteria></dataSet><clientEventList/></requestBody></serviceRequest>`;
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  }
];
