// Detecção de falha de LOGIN no resultado de uma ferramenta (gateway HTTP).
// Só conta resultado de erro: resposta de sucesso pode conter "bloqueado" como
// dado (ex.: cada item do menu traz "bloqueado": "false"), e isso não pode
// travar a sessão do agente. Mesmo critério do agent-env-bridge.cjs.
const LOGIN_FALHOU = /CORE_E05421|Falha no login|senha[^"]{0,40}inv[aá]lida|usu[aá]rio[^"]{0,40}bloquead/i;

export function falhaDeLogin(result) {
    if (!result || result.isError !== true) return false;
    return LOGIN_FALHOU.test(JSON.stringify(result));
}
