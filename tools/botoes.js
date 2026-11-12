// Tools: mge_dd_listar_botoes, mge_dd_criar_botao, mge_dd_remover_botao, mge_executar_botao_acao, mge_action_button
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { buildLoadRecordsInner, buildRemoveRecordInner, buildSaveRecordInner, callJson, callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_dd_listar_botoes",
    description: "Lista Botões de Ação (entidade BotaoAcao/TSIBTA), opcionalmente filtrados por instância. Somente leitura.",
    inputSchema: {
        type: "object",
        properties: {
            nomeInstancia: { type: "string", description: "Filtra por NOMEINSTANCIA (ex: Produto)" },
            limit: { type: "number", description: "Limite de linhas (default 50)" }
        }
    }
},
    handler: async (args) => {
    let expr = "1=1";
    const params = [];
    if (args.nomeInstancia) { expr = "this.NOMEINSTANCIA = ?"; params.push({ type: "S", value: args.nomeInstancia }); }
    const inner = buildLoadRecordsInner("BotaoAcao", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: args.limit || 50 });
    const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_dd_criar_botao",
    description: "Cria um novo Botão de Ação (entidade BotaoAcao) via CRUDServiceProvider.saveRecord. O campo CONFIG é o XML <actionConfig> em base64 conforme o padrão do Sankhya. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeInstancia: { type: "string", description: "Nome da instância/tela onde o botão aparece (ex: Produto)" },
            descricao: { type: "string", description: "Rótulo do botão" },
            tipo: { type: "string", description: "Obrigatório. SC (Script JS), RJ (Rotina Java), SP (Procedure) ou LC (Lançador)." },
            actionConfigXml: { type: "string", description: "XML da configuração.\\n- Javascript (SC): <actionConfig><runScript><![CDATA[...]]></runScript></actionConfig>.\\n- Java (RJ): <actionConfig><javaCall codModulo=\"42\" className=\"Classe\" refreshType=\"SEL\"/></actionConfig> (codModulo, className e refreshType são exigidos pela tela).\\n- Procedure (SP): <actionConfig><dbCall name=\"PROC\"/></actionConfig> (atributo name, como a tela grava; o esqueleto da procedure pode ser criado com mge_tela_criar_procedure_padrao).\n- Java (RJ) completo: <actionConfig><javaCall codModulo=\"42\" className=\"br.com.x.Classe\"/></actionConfig> (confira a classe com mge_tela_listar_classes_modulo).\n- Lançador (LC): <actionConfig><laucher resourceID=\"...\"/></actionConfig> (grafia do produto).\\n- Parâmetros Visuais: No topo do <actionConfig> coloque <params><promptParam name=\"QTD\" label=\"Quantidade\" paramType=\"I\" required=\"true\"/></params>.\\n- Transação manual: txManual=\"true\" é atributo de javaCall/dbCall/runScript, não de <actionConfig>. A ferramenta envia o CONFIG em base64 (transporte codificado do campo)." },
            controlaAcesso: { type: "boolean", description: "Se o botão deve respeitar controle de acesso (default true)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeInstancia", "descricao", "actionConfigXml"]
    }
},
    handler: async (args) => {
    const configBase64 = Buffer.from(args.actionConfigXml, "utf-8").toString("base64");
    const fields = {
        NOMEINSTANCIA: args.nomeInstancia,
        DESCRICAO: args.descricao,
        TIPO: args.tipo || "SP",
        CONFIG: configBase64,
        CONTROLAACESSO: args.controlaAcesso === false ? "N" : "S"
    };
    const requestBody = { rootEntity: "BotaoAcao", fields: { ...fields, CONFIG: "<base64 omitido no preview>" }, actionConfigXmlOriginal: args.actionConfigXml };
    return runGuardedWrite({
        args, toolName: "mge_dd_criar_botao", requestBody,
        execute: async () => {
            const inner = buildSaveRecordInner("BotaoAcao", fields, null, "br.com.sankhya.core.cfg.DicionarioDados");
            const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
            const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge", resourceID: "br.com.sankhya.core.cfg.DicionarioDados" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dd_remover_botao",
    description: "Remove um Botão de Ação pelo IDBTNACAO. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            idBtnAcao: { type: "number", description: "IDBTNACAO do botão a remover" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["idBtnAcao"]
    }
},
    handler: async (args) => {
    const requestBody = { rootEntity: "BotaoAcao", id: { IDBTNACAO: args.idBtnAcao } };
    return runGuardedWrite({
        args, toolName: "mge_dd_remover_botao", requestBody,
        execute: async () => {
            const inner = buildRemoveRecordInner("BotaoAcao", { IDBTNACAO: args.idBtnAcao }, "br.com.sankhya.core.cfg.DicionarioDados");
            const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
            const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge", resourceID: "br.com.sankhya.core.cfg.DicionarioDados" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_executar_botao_acao",
    description: "Simula a execução de um Botão de Ação. Monta o payload complexo (runScript, dbCall, rows array) sozinho a partir de parâmetros simples.",
    inputSchema: {
        type: "object",
        properties: {
            actionID: { type: "string", description: "IDBTNACAO (como string)" },
            tipo: { type: "string", description: "SC, SP ou RJ" },
            masterEntityName: { type: "string", description: "Nome da entidade (ex: AD_TESTE_HERMES)" },
            procName: { type: "string", description: "Obrigatório se tipo for SP: nome da Storage Procedure" },
            linhasSelecionadas: { 
                type: "array", 
                description: "Ex: [{\"CODIGO\": \"1\"}, {\"CODIGO\": \"2\"}]",
                items: { type: "object" }
            },
            parametros: {
                type: "object",
                description: "Dicionário opcional de parâmetros que a tela iria solicitar. Ex: {\"TIPO_CLIENTE\": \"VIP\", \"QTD\": 5}"
            },
            confirm: { type: "boolean", description: "true para executar de fato" }
        },
        required: ["actionID", "tipo", "masterEntityName", "linhasSelecionadas"]
    }
},
    handler: async (args) => {
    const rowsArr = args.linhasSelecionadas.map(r => {
        const keys = Object.keys(r);
        return { field: keys.map(k => ({ fieldName: k, "$": r[k] })) };
    });
    let payloadName = "";
    let serviceName = "";
    const callConfig = { actionID: args.actionID, masterEntityName: args.masterEntityName, rows: { row: rowsArr } };
    
    if (args.parametros) {
        const paramArr = Object.keys(args.parametros).map(k => {
            let val = args.parametros[k];
            let type = "S";
            if (typeof val === "number") {
                type = Number.isInteger(val) ? "I" : "F";
            }
            // Sankhya data format string is rarely inferred blindly, fallback to S if string
            return { type, paramName: k, "$": val.toString() };
        });
        callConfig.params = { param: paramArr };
    }

    if (args.tipo === "SC") {
        payloadName = "runScript";
        serviceName = "ActionButtonsSP.executeScript";
    } else if (args.tipo === "RJ") {
        payloadName = "javaCall";
        serviceName = "ActionButtonsSP.executeJava";
    } else if (args.tipo === "SP") {
        payloadName = "stpCall";
        serviceName = "ActionButtonsSP.executeSTP";
        callConfig.rootEntity = args.masterEntityName; // Obrigatório no Java backend para SP
        callConfig.procName = args.procName;
    } else {
        throw new Error("Tipo inválido. Escolha SC, RJ ou SP.");
    }
    const requestBody = { [payloadName]: callConfig };
    return runGuardedWrite({
        args, toolName: "mge_executar_botao_acao", requestBody,
        execute: async () => {
            const result = await callJson(serviceName, requestBody, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_action_button",
    description: "Aciona um Botão de Ação personalizado (TSIAUP/TSIBTA) no ERP. Informe o ID do Botão, a entidade raiz e a Procedure associada.",
    inputSchema: {
        type: "object",
        properties: {
            actionID: { type: "number", description: "IDBTNACAO da ação" },
            procName: { type: "string", description: "Nome da Stored Procedure ou Script (ex: STP_VALPED_TRANSF)" },
            rootEntity: { type: "string", description: "Entidade (ex: CabecalhoNota)" },
            rows: {
                type: "array",
                description: "Linhas selecionadas (PK). Ex: [{NUNOTA: 3368699}]. Formato nativo do AbstractAction.parseSource.",
                items: { type: "object" }
            },
            params: { 
                type: "array", 
                description: "Compat legado / params de popup. Ex: [{paramName: 'NUNOTA', type: 'I', val: 3368699}]. Se rows omitido, vira 1 linha.",
                items: { type: "object" }
            }
        },
        required: ["actionID", "procName", "rootEntity"]
    }
},
    handler: async (args) => {
    // AbstractAction.parseSource exige:
    // <rows><row><field fieldName="NUNOTA">123</field></row></rows>
    // Atributos no <row NUNOTA="..."/> são IGNORADOS — selectedRowsSize sobe mas os campos não entram na SP.
    const rowsSrc = args.rows || args.linhasSelecionadas || [];
    const parmsArray = args.params || [];
    let rowsXml = "";
    if (rowsSrc.length > 0) {
        rowsXml = rowsSrc.map(r => {
            const fields = Object.keys(r).map(k =>
                `<field fieldName="${k}">${r[k]}</field>`
            ).join("");
            return `<row>${fields}</row>`;
        }).join("");
    } else if (parmsArray.length > 0) {
        // Compat: params antigos viram UMA linha selecionada (PK da entidade)
        const fields = parmsArray.map(p =>
            `<field fieldName="${p.paramName}">${p.val}</field>`
        ).join("");
        rowsXml = `<row>${fields}</row>`;
    }
    const xmlParams = parmsArray.length > 0
        ? `<params>${parmsArray.map(p =>
            `<param type="${p.type || 'S'}" paramName="${p.paramName}" sequence="${p.sequence || 0}">${p.val}</param>`
          ).join("")}</params>`
        : "";
    const rawXml = `
        <stpCall actionID="${args.actionID}" procName="${args.procName}" rootEntity="${args.rootEntity}" masterEntityName="${args.rootEntity}">
            <rows>${rowsXml}</rows>
            ${xmlParams}
        </stpCall>
    `;
    const result = await callXml("ActionButtonsSP.executeSTP", rawXml, { module: "mge" });
    return jsonResult(result.data);
    }
  }
];
