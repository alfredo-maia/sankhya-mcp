// Prazo do gateway para cada chamada encaminhada ao processo do cliente.
// Sem opção, o SDK do MCP corta em 60 s (DEFAULT_REQUEST_TIMEOUT_MSEC); as tools
// abaixo precisam de mais. O processo filho tem o próprio limite, que deve ficar
// abaixo deste para a pessoa receber a mensagem clara do filho, e não um timeout cru.
export const LONG_TOOL_TIMEOUT_MS = 300000;

const LONGAS = new Set(["mge_servidor_log", "mge_relatorio_gerar", "mge_modulo_baixar_jar", "mge_modulo_descompilar_jar"]);

export function callOptionsFor(name) {
    return LONGAS.has(name) ? { timeout: LONG_TOOL_TIMEOUT_MS } : undefined;
}
