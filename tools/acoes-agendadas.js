// Tools: mge_aag_listar, mge_aag_criar, mge_aag_ativar_desativar, mge_aag_remover
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { buildLoadRecordsInner, buildRemoveRecordInner, buildSaveRecordInner, callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_aag_listar",
    description: "Lista Ações Agendadas (entidade AcaoAgendada/TSIAAG, tela br.com.sankhya.AcoesAgendadas). Somente leitura.",
    inputSchema: {
        type: "object",
        properties: {
            nome: { type: "string", description: "Filtra por NOME (ex: nome da procedure/classe/expressão)" },
            apenasAtivas: { type: "boolean", description: "Se true, retorna apenas ATIVO='S'" },
            limit: { type: "number", description: "Limite de linhas (default 50)" }
        }
    }
},
    handler: async (args) => {
    let expr = "1=1";
    const params = [];
    if (args.nome) { expr = "this.NOME LIKE ?"; params.push({ type: "S", value: `%${args.nome}%` }); }
    if (args.apenasAtivas) expr += " AND this.ATIVO = 'S'";
    const inner = buildLoadRecordsInner("AcaoAgendada", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.AcoesAgendadas", limit: args.limit || 50 });
    const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_aag_criar",
    description: "Cria uma nova Ação Agendada via CRUDServiceProvider.saveRecord (resourceID br.com.sankhya.AcoesAgendadas). ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            descricao: { type: "string", description: "Descrição super objetiva da ação" },
            nome: { type: "string", description: "Descritivo curto da ação" },
            acao: { type: "string", description: "DADO MAIS IMPORTANTE: Classe Java ou Nome da Stored Procedure a ser executada." },
            tipoAcao: { type: "string", description: "P=Procedure Banco (Stored Proc), J=Classe Java pura (implementa ScheduledAction)" },
            codModulo: { type: "number", description: "ID na TSIJAR se a classe vier de pacote de Java (módulo externo). Inválido para Procedure." },
            codUsuLogin: { type: "number", description: "CODUSU que rodará a sessão simulada em background (injetado na JapeSession.getProperty('usuario_logado'))" },
            expressaoGatilho: { type: "string", description: "Cron expression de agendamento (ex: '0 0 23 ? * 2,3,4,5,6') ou min:5 (exemplo freq)" },
            ativo: { type: "boolean", description: "Se nasce ativa (default true)" },
            autoTran: { type: "boolean", description: "Se roda em transação própria (default true)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["descricao", "nome", "acao", "tipoAcao", "expressaoGatilho"]
    }
},
    handler: async (args) => {
    const fields = {
        DESCRICAO: args.descricao,
        NOME: args.nome,
        ACAO: args.acao,
        TIPOACAO: args.tipoAcao,
        EXPGATILHO: args.expressaoGatilho,
        TIPOGATILHO: args.expressaoGatilho.includes(":") ? "I" : "C", // I = Intervalo, C = Cron
        ATIVO: args.ativo === false ? "N" : "S",
        AUTOTRAN: args.autoTran === false ? "N" : "S"
    };
    if (args.codModulo) fields.CODMODULO = args.codModulo;
    if (args.codUsuLogin) fields.CODUSULOGIN = args.codUsuLogin;
    const requestBody = { rootEntity: "AcaoAgendada", fields };
    return runGuardedWrite({
        args, toolName: "mge_aag_criar", requestBody,
        execute: async () => {
            const inner = buildSaveRecordInner("AcaoAgendada", fields, null, "");
            const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
            const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_aag_ativar_desativar",
    description: "Ativa ou desativa uma Ação Agendada existente pelo NUAAG. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuAag: { type: "number", description: "NUAAG da ação agendada" },
            ativo: { type: "boolean", description: "true para ativar, false para desativar" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuAag", "ativo"]
    }
},
    handler: async (args) => {
    const requestBody = { rootEntity: "AcaoAgendada", key: { NUAAG: args.nuAag }, fields: { ATIVO: args.ativo ? "S" : "N" } };
    return runGuardedWrite({
        args, toolName: "mge_aag_ativar_desativar", requestBody,
        execute: async () => {
            const inner = buildSaveRecordInner("AcaoAgendada", { ATIVO: args.ativo ? "S" : "N" }, { NUAAG: args.nuAag }, "br.com.sankhya.AcoesAgendadas");
            const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
            const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_aag_remover",
    description: "Remove uma Ação Agendada pelo NUAAG. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuAag: { type: "number", description: "NUAAG da ação agendada a remover" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuAag"]
    }
},
    handler: async (args) => {
    const requestBody = { rootEntity: "AcaoAgendada", id: { NUAAG: args.nuAag } };
    return runGuardedWrite({
        args, toolName: "mge_aag_remover", requestBody,
        execute: async () => {
            const inner = buildRemoveRecordInner("AcaoAgendada", { NUAAG: args.nuAag }, "br.com.sankhya.AcoesAgendadas");
            const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
            const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  }
];
