// Tools: mge_nfe_gerar_lote, mge_dmexe
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { recusaDdl } from "../core/ddl-guard.js";
import { xmlEscape } from "../core/config.js";
import { callJson, callXml, errorResult, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_nfe_gerar_lote",
    description: "Aciona o serviço nativo ServicosNfeSP.gerarLote no mgecom, enviando as notas selecionadas para processamento e emissão de Lote na Sefaz (NF-e). Altera a nota para Aguardando Retorno.",
    inputSchema: {
        type: "object",
        properties: {
            nuNotas: { type: "array", items: { type: "integer" }, description: "Lista de NUNOTAs a serem enviadas no Lote", minItems: 1 },
            confirm: { type: "boolean", description: "Se false, apenas exibe o XML que seria enviado" }
        },
        required: ["nuNotas"]
    }
},
    handler: async (args) => {
    const notasXml = args.nuNotas.map(n => `<nota NUNOTA="${xmlEscape(n)}"/>`).join("");
    const rawXml = `<notas>${notasXml}</notas>`;
    const requestBody = { notas: args.nuNotas };
    return runGuardedWrite({
        args, toolName: "mge_nfe_gerar_lote", requestBody,
        execute: async () => {
            const xml = wrapServiceRequest("ServicosNfeSP.gerarLote", rawXml);
            const result = await callXml("ServicosNfeSP.gerarLote", xml, { module: "mgecom" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dmexe",
    description: "Executa PL/SQL via tabela-ponte DMEXE (CRUDServiceProvider.saveRecord). Usado para DML e para DDL de objetos que não são tabela/coluna (procedure, trigger, view, índice, sequence, constraint). CREATE/ALTER/DROP TABLE e ADD/MODIFY/DROP COLUMN são RECUSADOS por padrão: 'criar tabela' no Sankhya é pelo Construtor (mge_tela_criar_tabela). tabela e campos de tela nascem pelo Construtor de Telas (mge_dd_criar_tabela_personalizada + mge_dd_criar_campo), que gravam o Dicionário de Dados e fazem o CREATE/ALTER TABLE. Tabela criada aqui fica fora do dicionário (JapeFactory não a enxerga); se isso já aconteceu, use mge_tela_registrar_tabela_existente. Guia: sankhya://guides/construtor-telas. Dry-run por padrão — confirme com confirm=true.",
    inputSchema: {
        type: "object",
        properties: {
            plsql: { type: "string", description: "Bloco PL/SQL (BEGIN...END; ou CREATE OR REPLACE...). Sem prefixo sql.update — PLSQL puro." },
            tipo: { type: "string", description: "TIPO da DMEXE (default: U = executar SQL/PLSQL)." },
            ddlForaDoDicionario: { type: "string", description: "Só para exceção rara: justificativa (mín. 30 caracteres) para executar CREATE/ALTER/DROP TABLE de tabela que nunca será entidade/tela. Sem ela, DDL de tabela ou coluna é recusado." },
            confirm: { type: "boolean", description: "true para gravar/executar de fato (default: dry-run)." }
        },
        required: ["plsql"]
    }
},
    handler: async (args) => {
    const plsql = String(args.plsql || "").trim();
    if (!plsql) throw new Error("plsql é obrigatório");
    const recusa = recusaDdl(plsql, args);
    if (recusa) return errorResult(recusa);
    const tipo = args.tipo || "U";
    const requestBody = {
        dataSet: {
            rootEntity: "DMEXE",
            includePresentationFields: "N",
            dataRow: {
                localFields: {
                    TIPO: { $: tipo },
                    EXECUTAR: { $: "S" },
                    PLSQL: { $: plsql }
                }
            },
            entity: { fieldset: { list: "TIPO,EXECUTAR,PLSQL" } }
        }
    };
    return runGuardedWrite({
        args, toolName: "mge_dmexe", requestBody,
        execute: async () => {
            const result = await callJson("CRUDServiceProvider.saveRecord", requestBody, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  }
];
