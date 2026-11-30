// Tools: mge_dd_listar_botoes, mge_dd_criar_botao, mge_dd_remover_botao, mge_executar_botao_acao, mge_action_button
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { buildLoadRecordsInner, buildRemoveRecordInner, callJson, callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";
import { createButton } from '../core/button-write.js';
import { withForbiddenDiagnostic } from '../core/action-button-diagnostic.js';
import { confirmationParams, withConfirmationPrompt } from '../core/action-button-confirm.js';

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
    description: "Cria Botão de Ação por INSERT TSIBTA via DMEXE (Oracle/SQL Server, conforme o perfil), sem saveRecord direto de BotaoAcao nem DatasetSP.save. IDBTNACAO usa STP_KEYGEN_TGFNUM, CONFIG é XML cru em CLOB e a transação valida XML/tipo/módulo/instância e descrição duplicada. Depois confere a chave e reinicia a entidade. Sem retry/fallback de escrita; se gravadoNoBanco=true ou resultado desconhecido, não repita a criação. Não executa a rotina. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeInstancia: { type: "string", description: "Nome da instância/tela onde o botão aparece (ex: Produto)" },
            descricao: { type: "string", description: "Rótulo do botão" },
            tipo: { type: "string", description: "Padrão SP. Informe explicitamente SC (Script JS), RJ (Rotina Java), SP (Procedure) ou LC (Lançador)." },
            actionConfigXml: { type: "string", description: "XML cru <actionConfig>, gravado em CLOB via DMEXE, sem base64 persistido. RJ: <actionConfig><javaCall codModulo=\"42\" className=\"br.exemplo.Botao\" entityName=\"Produto\" refreshType=\"NONE\" txManual=\"false\"/></actionConfig>; entityName deve ser a mesma nomeInstancia. SP: <actionConfig><dbCall name=\"PROC\" rootEntity=\"Produto\" refreshType=\"SEL\" txManual=\"false\"/></actionConfig>; rootEntity é obrigatório e deve ser a mesma nomeInstancia (sem ele o ERP responde \"Erro interno.\" em toda execução). Procedure com pop-up usa ACT_ESCOLHER_SIMNAO/ACT_CONFIRMAR(titulo, texto, P_IDSESSAO, sequencia). SC (JavaScript/Rhino): <actionConfig><runScript entityName=\"Produto\" refreshType=\"SEL\" txManual=\"false\"><![CDATA[...]]></runScript></actionConfig>; entityName é obrigatório e deve ser a mesma nomeInstancia (sem ele o ERP responde \"Erro interno.\" em toda execução). LC: <actionConfig><laucher resourceID=\"...\"/></actionConfig> (grafia nativa). Parâmetros: <params><promptParam name=\"QTD\" label=\"Quantidade\" paramType=\"I\" required=\"true\"/></params>. txManual é atributo da chamada. Confira a classe no JAR antes de criar; o dry-run não executa XMLTYPE no Oracle nem testa a rotina." },
            controlaAcesso: { type: "boolean", description: "Se o botão deve respeitar controle de acesso (default true)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeInstancia", "descricao", "actionConfigXml"]
    }
},
    handler: async (args) => {
    return createButton(args);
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
    description: "Executa um Botão de Ação (como o clique na tela). Monta o payload (runScript, javaCall, stpCall, rows) a partir de parâmetros simples. Se a rotina abrir pop-up de confirmação (Sim/Não), a resposta traz confirmacaoPendente com título, mensagem e as respostasConfirmacao prontas: leia a mensagem e reexecute com os mesmos argumentos + respostasConfirmacao para clicar Sim (ou Não). ESCRITA NO ERP: dry-run por padrão.",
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
            respostasConfirmacao: {
                type: "array",
                description: "Respostas aos pop-ups de confirmação da rotina (o clique em Sim/Não). Use exatamente o que veio em confirmacaoPendente.respostasConfirmacao. Ex: [{\"sequencia\": 0, \"resposta\": \"S\", \"simNao\": true}]. Não passe a resposta dentro de parametros.",
                items: {
                    type: "object",
                    properties: {
                        sequencia: { type: "number", description: "confirmacaoPendente.sequencia" },
                        resposta: { type: "string", enum: ["S", "N"], description: "S = Sim, N = Não (só quando permiteNao=true)" },
                        simNao: { type: "boolean", description: "confirmacaoPendente.permiteNao" }
                    },
                    required: ["sequencia", "resposta", "simNao"]
                }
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
    const confirmParams = confirmationParams(args.respostasConfirmacao);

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
    if (confirmParams.length) {
        callConfig.params = { param: [...(callConfig.params?.param || []), ...confirmParams] };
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
            const data = withConfirmationPrompt(result.data, args.respostasConfirmacao);
            return jsonResult(data.confirmacaoPendente ? data : withForbiddenDiagnostic(data, { comLinhas: rowsArr.length > 0 }));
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
    return jsonResult(withForbiddenDiagnostic(result.data, { comLinhas: rowsXml.length > 0 }));
    }
  }
];
