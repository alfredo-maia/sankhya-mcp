// Tools: mge_gateway_status, mge_gateway_probe
// Diagnóstico da opção C (OAuth2 Gateway) e identificação da trava de Bearer Token.
import { jsonResult } from "../core/http.js";
import { gatewayStatus, getGatewayToken, isGatewayConfigured } from "../core/gateway.js";

export default [
  {
    definition: {
      name: "mge_gateway_status",
      description: "Diagnóstico da opção C (OAuth2 Gateway): se está configurado, modo de anexação (reactive/always), estado do access_token em cache e a ÚLTIMA vez que a trava do Gateway foi detectada (TOKEN_AUSENTE/TOKEN_NAO_DO_GATEWAY/TOKEN_EXPIRADO/TOKEN_INVALIDO). Serve para identificar se o ERP está exigindo Bearer Token e se o MCP está apto a suprir.",
      inputSchema: { type: "object", properties: {} }
    },
    handler: async () => jsonResult(gatewayStatus())
  },
  {
    definition: {
      name: "mge_gateway_probe",
      description: "Testa as credenciais do Gateway buscando um access_token agora (força refresh). Não altera dados no ERP. Retorna sucesso/falha e a expiração, para validar a opção C antes de depender dela.",
      inputSchema: { type: "object", properties: {} }
    },
    handler: async () => {
      if (!isGatewayConfigured()) {
        return jsonResult({ ok: false, configured: false, message: "Gateway não configurado (defina SANKHYA_GATEWAY_CLIENT_ID/SECRET/X_TOKEN)." });
      }
      try {
        await getGatewayToken({ force: true });
        return jsonResult({ ok: true, ...gatewayStatus() });
      } catch (e) {
        return jsonResult({ ok: false, error: e.message, ...gatewayStatus() });
      }
    }
  }
];
