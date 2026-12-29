// Prazo do gateway para cada chamada encaminhada ao processo do cliente.
// Sem opção, o SDK do MCP corta em 60 s (DEFAULT_REQUEST_TIMEOUT_MSEC); as tools
// abaixo precisam de mais. O processo filho tem o próprio limite, que deve ficar
// abaixo deste para a pessoa receber a mensagem clara do filho, e não um timeout cru.
import { READ_TOOLS } from "./tool-policy.js";

export const LONG_TOOL_TIMEOUT_MS = 300000;

const LONGAS = new Set(["mge_servidor_log", "mge_relatorio_gerar", "mge_modulo_baixar_jar", "mge_modulo_descompilar_jar"]);

// Consulta SQL: até 40 s (core/relay.js), mais dois logins de até 20 s (o primeiro e o refeito se a sessão venceu).
const CONSULTA_MS = 90000;

export function callOptionsFor(name) {
    if (name === "mge_dbexplorer_query") return { timeout: CONSULTA_MS };
    // Gravação: vários envios de até 20 s cada. Cortar no meio deixaria a pessoa sem saber o que foi gravado.
    return LONGAS.has(name) || !READ_TOOLS.has(name) ? { timeout: LONG_TOOL_TIMEOUT_MS } : undefined;
}
