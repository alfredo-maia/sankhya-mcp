// Tools: mge_pref_ler, mge_pref_salvar, mge_pref_remover
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { buildLoadRecordsInner, callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_pref_ler",
    description: "Lê o valor de um ou mais parâmetros do sistema (TSIPAR / entidade ParametroSistema) da tela Preferências (br.com.sankhya.core.cfg.Preferencias). Somente leitura.",
    inputSchema: {
        type: "object",
        properties: {
            chaves: { type: "array", items: { type: "string" }, description: "Lista de chaves TSIPAR a consultar (ex: ['PRECALLSERV','MODREGCENTRAL']). Se omitido, retorna as chaves-alvo conhecidas de callback/registro central." }
        }
    }
},
    handler: async (args) => {
    const chaves = args.chaves && args.chaves.length
        ? args.chaves
        : ["CBACKCABAFT", "CBACKCABBEF", "CBACKCONFPORAFT", "CBACKCONFPORBEF", "CBACKPRCCONFAFT", "CBACKPRCCONFBEF", "CBACKPRCFATDOC", "CBACKXMLNFEAFT", "CBACKWMSRECB", "PRECALLSERV", "MODREGCENTRAL"];
    const placeholders = chaves.map(() => "?").join(",");
    const params = chaves.map(c => ({ type: "S", value: c }));
    const inner = buildLoadRecordsInner("ParametroSistema", { criteriaExpression: `this.CHAVE IN (${placeholders})`, parameters: params, resourceID: "br.com.sankhya.core.cfg.Preferencias", limit: 200 });
    const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_pref_salvar",
    description: "Grava/atualiza o valor de um parâmetro do sistema (TSIPAR) via ManutencaoPreferenciasSP.saveParameterValue. Cobre em especial os parâmetros de callback (CBACKCABAFT, CBACKCABBEF, CBACKCONFPORAFT, CBACKCONFPORBEF, CBACKPRCCONFAFT, CBACKPRCCONFBEF, CBACKPRCFATDOC, CBACKXMLNFEAFT, CBACKWMSRECB, PRECALLSERV, MODREGCENTRAL) e qualquer outro TSIPAR. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            chave: { type: "string", description: "Chave do parâmetro TSIPAR (ex: PRECALLSERV)" },
            valor: { type: "string", description: "Novo valor a gravar" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["chave", "valor"]
    }
},
    handler: async (args) => {
    const requestBody = { param: { chave: args.chave, valor: args.valor } };
    return runGuardedWrite({
        args, toolName: "mge_pref_salvar", requestBody,
        execute: async () => {
            const xml = `<serviceRequest serviceName="ManutencaoPreferenciasSP.saveParameterValue"><requestBody><param name="${xmlEscape(args.chave)}"><value><![CDATA[${args.valor}]]></value></param></requestBody></serviceRequest>`;
            const result = await callXml("ManutencaoPreferenciasSP.saveParameterValue", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_pref_remover",
    description: "Remove um parâmetro do sistema (TSIPAR) via ManutencaoPreferenciasSP.removeParameter (deleta a linha; equivale a resetar para o valor default do sistema). ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            chave: { type: "string", description: "Chave do parâmetro TSIPAR" },
            codUsu: { type: "number", description: "Código do usuário dono do parâmetro (default 0 = parâmetro global)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["chave"]
    }
},
    handler: async (args) => {
    const requestBody = { parametros: { chave: args.chave, usuario: args.codUsu || 0 } };
    return runGuardedWrite({
        args, toolName: "mge_pref_remover", requestBody,
        execute: async () => {
            const xml = `<serviceRequest serviceName="ManutencaoPreferenciasSP.removeParameter"><requestBody><parametros chave="${xmlEscape(args.chave)}" usuario="${xmlEscape(args.codUsu || 0)}"/></requestBody></serviceRequest>`;
            const result = await callXml("ManutencaoPreferenciasSP.removeParameter", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  }
];
