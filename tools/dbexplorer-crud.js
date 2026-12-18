// Tools: mge_dbexplorer_query, mge_crud_find, mge_crud_load_records
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callJson, callXml, errorResult, jsonResult } from "../core/http.js";
import { cabecalho, ordemValida, lerCampo, listarTudo, lerRegistros } from "../core/crud-paging.js";
import { chaveDaEntidade, criterioComLigacoes } from "./crud-resumo.js";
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
    const h = cabecalho(result.data);
    if (!h.limitedResultSize) return jsonResult(result.data);
    return { content: [{ type: "text", text: typeof result.data === "string" ? result.data : JSON.stringify(result.data) },
        { type: "text", text: `ATENÇÃO: o Sankhya cortou o resultado em ${h.limitedResultSize} registros; há mais. Para totais, contagens ou rankings use mge_crud_resumir (lê tudo); para listar, use mge_crud_load_records com pagina.` }] };
    }
  },
  {
    definition: {
    name: "mge_crud_load_records",
    description: "Carrega registros avançados com dataSet via CRUDServiceProvider.loadRecords (XML). Suporta join com fieldset e critérios parametrizados. Sem pagina devolve até 500 registros (o Sankhya corta o resto e avisa); com pagina devolve 50 por página e diz se há mais. Para totais, contagens e rankings use mge_crud_resumir.",
    inputSchema: {
        type: "object",
        properties: {
            rootEntity: { type: "string", description: "Entidade raiz (ex: Custo, RateioRecDesp)" },
            fieldset: { type: "string", description: "Lista de campos separados por vírgula ou * (default: *)" },
            criteriaExpression: { type: "string", description: "Expressão de critério com placeholders '?' (ex: this.CODPROD = ?). É SQL sobre a tabela da entidade: Ligacao.CAMPO não existe nele, mas o MCP traduz predicado simples sobre ligação (Parceiro.TIPPESSOA = 'J', IN, LIKE, BETWEEN, IS NULL, também Parceiro.Cidade.NOMECID) para subconsulta pela chave (this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')); só entram linhas que têm a ligação (com IS NULL, NOT IN, <> a linha com a chave vazia fica de fora; se quiser ela, some OR this.CODPARC IS NULL); o que for mais complexo é recusado com a subconsulta pronta para completar." },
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
            pagina: { type: "integer", description: "Página (0, 1, 2...) de 50 registros, na ordem de ordenarPor. Sem pagina, o Sankhya devolve até 500 e corta o resto." },
            ordenarPor: { type: "string", description: "Ordem dos registros (ex.: this.NUNOTA, this.DTNEG DESC). Recomendado com pagina, para as páginas não se repetirem." },
            todas: { type: "boolean", description: "true = o MCP percorre o filtro inteiro e devolve todas as linhas (até maxLinhas), em JSON. Para somas, contagens e rankings prefira mge_crud_resumir." },
            maxLinhas: { type: "integer", description: "Com todas=true: máximo de linhas devolvidas (padrão 1000, máximo 5000)." }
        },
        required: ["rootEntity", "criteriaExpression"]
    }
},
    handler: async (args) => {
    // Ligacao.CAMPO no critério vira ORA-00904 no Sankhya: traduz para subconsulta antes de enviar
    const t = await criterioComLigacoes(String(args.criteriaExpression ?? "").trim(), args.rootEntity);
    if (t.erro) return errorResult(t.erro);
    const criteriaExpression = t.expressao;
    const paramsXml = (args.parameters || [])
        .map(p => `<parameter type="${xmlEscape(p.type || "S")}">${xmlEscape(p.value)}</parameter>`)
        .join("");
    if (args.todas === true) {
        if (args.pagina !== undefined) return errorResult("Use todas=true OU pagina, não os dois.");
        const fs = String(args.fieldset ?? "*").trim();
        let campos = "*";
        if (fs && fs !== "*") {
            campos = [];
            for (const f of fs.split(",").map((x) => x.trim()).filter(Boolean)) {
                const c = lerCampo(f);
                if (!c || c.periodo) return errorResult(`fieldset inválido para todas=true: ${f}. Use CAMPO ou Ligacao.CAMPO separados por vírgula.`);
                campos.push(c);
            }
        }
        const maxLinhas = Math.min(Math.max(Number.isInteger(args.maxLinhas) ? args.maxLinhas : 1000, 1), 5000);
        try {
            return jsonResult(await listarTudo({ rootEntity: args.rootEntity, criteriaExpression: criteriaExpression || "1 = 1", parameters: args.parameters ?? [], campos, maxLinhas, prazoMs: 120000 }, {
                chave: (ent) => chaveDaEntidade(ent),
                loadRecords: async (x) => (await callXml("CRUDServiceProvider.loadRecords", x, { module: "mge" })).data,
            }));
        } catch (e) {
            return errorResult(`Leitura não concluída: ${e.message}`);
        }
    }
    if (args.pagina !== undefined && (!Number.isInteger(args.pagina) || args.pagina < 0 || args.pagina > 100000)) return errorResult("pagina deve ser um inteiro a partir de 0.");
    if (args.ordenarPor !== undefined && !ordemValida(args.ordenarPor)) return errorResult("ordenarPor inválido: use campos da entidade, ex.: this.NUNOTA ou this.DTNEG DESC, this.NUNOTA.");
    const extra = (Number.isInteger(args.pagina) ? ` offsetPage="${args.pagina}"` : "") + (args.ordenarPor ? ` orderByExpression="${xmlEscape(args.ordenarPor)}"` : "");
    const xml = `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet rootEntity="${xmlEscape(args.rootEntity)}"${extra}><entity><fieldset list="${xmlEscape(args.fieldset || "*")}"/></entity><criteria>${paramsXml}<expression>${xmlEscape(criteriaExpression)}</expression></criteria></dataSet><clientEventList/></requestBody></serviceRequest>`;
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    // recusa do Sankhya com ORA-00904 "LIGACAO"."CAMPO" ou "RAIZ"."CAMPO": a mensagem já traz como escrever
    try { lerRegistros(result.data, args.rootEntity); } catch (e) { if (e.dica) return errorResult(e.message); }
    const h = cabecalho(result.data);
    const nota = h.hasMore
        ? `HÁ MAIS REGISTROS: esta é a página ${h.offsetPage ?? args.pagina}; chame de novo com pagina=${(h.offsetPage ?? args.pagina) + 1} (mesmo filtro e ordenarPor). Para totais ou rankings use mge_crud_resumir.`
        : h.limitedResultSize
            ? `ATENÇÃO: o Sankhya cortou o resultado em ${h.limitedResultSize} registros; há mais. Para totais, contagens ou rankings use mge_crud_resumir (lê tudo); para listar tudo, use pagina=0, 1, 2... com ordenarPor.`
            : null;
    if (!nota) return jsonResult(result.data);
    return { content: [{ type: "text", text: typeof result.data === "string" ? result.data : JSON.stringify(result.data) }, { type: "text", text: nota }] };
    }
  }
];
