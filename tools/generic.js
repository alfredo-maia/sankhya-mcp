// Tools: mge_mobile_login, mge_session_status, mge_generic_raw_service
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { BASE_URL, HTTP_TIMEOUT_MS, SANKHYA_PASS, SANKHYA_USER } from "../core/config.js";
import { getCachedSession, getSession, setCachedSession, writeSessionToCookiesFile, GATEWAY_SEM_SESSAO } from "../core/session.js";
import { callJson, callXml, errorResult, jsonResult } from "../core/http.js";
import axios from "axios";
import { extractSaveRecordResult, isSaveRecord, saveRecordGuideUri } from "../core/save-record.js";
import { recusaDdl } from "../core/ddl-guard.js";
import { assertClientVpnActive } from "../core/vpn-guard.js";
import { sqlUsuarioIntegracao } from "../core/gateway-identity.js";
import { isGatewayTransport, gatewayApiBase, gatewayStatus } from "../core/gateway.js";

export default [
  {
    definition: {
    name: "mge_mobile_login",
    description: "Realiza login MobileLoginSP.login via JSON, salva o JSESSIONID em cookies_sankhya.json e retorna a sessão. Normalmente não é necessário chamar manualmente: as demais tools fazem login automático quando a sessão expira.",
    inputSchema: {
        type: "object",
        properties: {
            nomusu: { type: "string", description: "Nome do usuário (ex: SUP). Se omitido, usa SANKHYA_MGE_USER do ambiente." },
            interno: { type: "string", description: "Senha. Se omitida, usa SANKHYA_MGE_PASS do ambiente." }
        }
    }
},
    handler: async (args) => {
    // modo API Gateway: não há login legado; nunca mandar usuário e senha ao host do Gateway
    if (isGatewayTransport()) return errorResult(GATEWAY_SEM_SESSAO);
    if (args.nomusu || args.interno) {
        // Login explícito com credenciais informadas pelo chamador
        await assertClientVpnActive();
        const url = `${BASE_URL}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`;
        const payload = {
            serviceName: "MobileLoginSP.login",
            requestBody: {
                NOMUSU: { "$": args.nomusu || SANKHYA_USER },
                INTERNO: { "$": args.interno || SANKHYA_PASS },
                KEEPCONNECTED: { "$": "S" }
            }
        };
        const r = await axios.post(url, payload, { headers: { "Content-Type": "application/json", "Accept": "application/json" }, timeout: HTTP_TIMEOUT_MS });
        const jsess = r.data?.responseBody?.jsessionid?.["$"];
        if (jsess && String(r.data?.status) === "1") {
            setCachedSession({ jsessionid: jsess, obtainedAt: Date.now() });
            writeSessionToCookiesFile(jsess);
        }
        return jsonResult(r.data);
    }
    const jsess = await getSession(true);
    return jsonResult({ status: "1", jsessionid: jsess });
    }
  },
  {
    definition: {
    name: "mge_session_status",
    description: "Verifica se a sessão atual está ativa (faz uma consulta leve no banco) e retorna diagnóstico de conectividade com o Sankhya.",
    inputSchema: { type: "object", properties: {} }
},
    handler: async (args) => {
    try {
        const result = await callJson("DbExplorerSP.executeQuery", { sql: "SELECT COUNT(*) FROM TGFCAB" });
        if (isGatewayTransport()) {
            // modo API Gateway: sem sessão nem usuário no cadastro; age o usuário de integração do token
            const quem = await callJson("DbExplorerSP.executeQuery", { sql: sqlUsuarioIntegracao(process.env.SANKHYA_DB_TYPE) }).catch(() => null);
            const linha = quem?.data?.responseBody?.rows?.[0];
            return jsonResult({
                transport: "gateway",
                apiBase: gatewayApiBase(),
                user: linha ? { codUsu: Number(linha[0]), nome: String(linha[1] ?? "").trim(), tipo: "usuário de integração" } : null,
                gateway: gatewayStatus(),
                ping: result
            });
        }
        return jsonResult({
            transport: "legacy",
            baseUrl: BASE_URL,
            user: SANKHYA_USER,
            sessionCached: !!getCachedSession(),
            sessionAgeMs: getCachedSession() ? Date.now() - getCachedSession().obtainedAt : null,
            ping: result
        });
    } catch (e) {
        return errorResult(`Falha ao verificar sessão: ${e.message}`);
    }
    }
  },
  {
    definition: {
    name: "mge_generic_raw_service",
    description: `Executa qualquer serviço arbitrário service.sbr no formato XML ou JSON, com login automático e retry de sessão. Use como escape hatch para serviços ainda não modelados como tool dedicada. CRUDServiceProvider.saveRecord: leia antes o guia ${saveRecordGuideUri} (resources/read). Resumo: dataSet@rootEntity = instância; <entity path=""><fieldset list="..."/></entity> é obrigatório; dataRow/localFields com os campos; sem <key> = inclusão; <key> com PK completa = alteração, ou INCLUSÃO se a PK não existir (upsert); FK do pai em <foreingKey> (grafia do Sankhya; foreignKey é ignorado). O retorno traz a PK raiz em responseBody/entities/entity (campos sem prefixo); esta tool devolve registrosGravados já extraídos. O dry-run lista avisos sobre o corpo. Escrita só com autorização de escrita da fase; em produção sem autorização, apenas leitura.`,
    inputSchema: {
        type: "object",
        properties: {
            module: { type: "string", description: "mge ou mgecom (default: mge)" },
            serviceName: { type: "string", description: "Nome do serviço Sankhya" },
            contentType: { type: "string", description: "json ou xml (default: json)" },
            payload: { type: "string", description: "Corpo cru da requisição" },
            ddlForaDoDicionario: { type: "string", description: "Só para exceção rara: justificativa (mín. 30 caracteres) para DDL de tabela/coluna que nunca será entidade." }
        },
        required: ["serviceName", "payload"]
    }
},
    handler: async (args) => {
    const module = args.module || "mge";
    // Mesma trava do mge_dmexe: DDL de tabela/coluna pelo serviço genérico (DMEXE,
    // DbExplorer etc.) deixa a tabela fora do dicionário.
    const recusa = recusaDdl(args.payload, args);
    if (recusa) return errorResult(recusa);
    const isJson = (args.contentType || "json").toLowerCase() === "json";
    if (isJson) {
        const data = JSON.parse(args.payload);
        const result = await callJson(args.serviceName, data.requestBody !== undefined ? data.requestBody : data, { module });
        return jsonResult(withSaveRecordSummary(args.serviceName, result.data));
    } else {
        const result = await callXml(args.serviceName, args.payload, { module });
        return jsonResult(withSaveRecordSummary(args.serviceName, result.data));
    }
    }
  }
];

// Para saveRecord, devolve os registros gravados (com a PK raiz) junto da resposta bruta.
function withSaveRecordSummary(serviceName, data) {
    if (!isSaveRecord(serviceName)) return data;
    return { registrosGravados: extractSaveRecordResult(data), guia: saveRecordGuideUri, resposta: data };
}
