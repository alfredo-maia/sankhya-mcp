// Política central de ferramentas (aplicada no dispatch do index.js).
//
// 1. READ_TOOLS é a lista fechada de ferramentas que não gravam nem executam
//    rotina de negócio. Toda ferramenta fora dela é tratada como escrita/execução.
// 2. Com SANKHYA_ALLOW_WRITE=false, só READ_TOOLS aparecem em tools/list e
//    podem ser chamadas; o resto é recusado antes do handler (inclusive dry-run).
// 3. Ferramentas de escrita que não tinham guard-rail próprio passam a exigir
//    confirm=true; sem ele, devolvem só o preview (dry-run).
// 4. mge_dbexplorer_query aceita somente uma instrução SELECT/WITH.
// 5. Dry-run de CRUDServiceProvider.saveRecord via mge_generic_raw_service
//    traz avisos sobre o corpo (sem bloquear) e o guia sankhya://guides/save-record.

import { isSaveRecord, lintSaveRecordPayload, saveRecordGuideUri } from "./save-record.js";

export const READ_TOOLS = new Set([
    "mge_mobile_login",
    "mge_session_status",
    "mge_dashboard_get_layout",
    "mge_gadget_download_xml",
    "mge_dbexplorer_query",
    "mge_crud_find",
    "mge_crud_load_records",
    "mge_crud_resumir",
    "mge_relatorio_gerar",
    "mge_consulta_produtos",
    "mge_kardex_gerar",
    "mge_simular_valores_nota",
    "mge_nota_segunda_via",
    "mge_boleto_segunda_via",
    "mge_dd_listar_tabelas",
    "mge_dd_listar_campos",
    "mge_dd_listar_eventos",
    "mge_dd_listar_botoes",
    "mge_aag_listar",
    "mge_pref_ler",
    "mge_tela_verificar_view",
    // Construtor de Telas (tools/construtor-telas.js): consultas sem efeito em dados.
    "mge_tela_buscar_atributos_campo",
    "mge_tela_buscar_painel_filtros",
    "mge_tela_carregar_campos_apresentacao",
    "mge_tela_carregar_campos_tabela",
    "mge_tela_listar_categorias",
    "mge_tela_buscar_filtro_formulario",
    "mge_tela_ler_config_pesquisa",
    "mge_tela_exportar_entidade",
    "mge_tela_ajuda_abrir",
    "mge_tela_listar_telas",
    "mge_tela_listar_opcoes",
    "mge_tela_listar_propriedades_campo",
    "mge_tela_listar_ligacoes",
    "mge_tela_listar_classes_modulo",
    "mge_tela_procedure_existe",
    "mge_menu_listar_pastas",
    "mge_menu_localizar_lancador",
    "mge_guia",
    "mge_modulo_listar",
    "mge_modulo_baixar_jar",
    "mge_modulo_descompilar_jar",
    "mge_modulo_ler_classe",
    "mge_modulo_buscar_codigo",
    "mge_certificacao_regras",
    "mge_modulo_status_deploy",
    "mge_modulo_status_ativador",
    "mge_modulo_listar_deploys",
    "mge_servidor_log"
]);

// Escritas/execuções cujo handler não tem dry-run próprio.
export const CONFIRM_REQUIRED = new Set([
    "mge_faturar_nota",
    "mge_action_button",
    "mge_generic_raw_service"
]);

export function isReadTool(name) {
    return READ_TOOLS.has(name);
}

export function visibleTools(allTools, allowWrite) {
    const defs = allTools.map(t => t.definition);
    const shown = allowWrite ? defs : defs.filter(d => READ_TOOLS.has(d.name));
    return shown.map(d => CONFIRM_REQUIRED.has(d.name) ? withConfirm(d) : d);
}

function withConfirm(def) {
    const schema = def.inputSchema || { type: "object", properties: {} };
    return {
        ...def,
        description: `${def.description} ESCRITA/EXECUÇÃO NO ERP: dry-run por padrão, use confirm=true para executar.`,
        inputSchema: {
            ...schema,
            properties: {
                ...(schema.properties || {}),
                confirm: { type: "boolean", description: "true para executar de fato. Default false = apenas preview." }
            }
        }
    };
}

// Devolve null quando a chamada pode seguir para o handler; caso contrário,
// o resultado MCP a devolver no lugar (erro ou dry-run).
export function checkCall(name, args, allowWrite, readOnlyReason = '') {
    if (!READ_TOOLS.has(name) && !allowWrite) {
        if (readOnlyReason === 'token') {
            return error(`Ferramenta ${name} bloqueada: este token é só de leitura (escolhido ao gerá-lo no portal), embora sua concessão permita escrita. Para gravar, gere no portal, em Conectar, um token com "Leitura e escrita". Nenhuma chamada foi enviada ao ERP.`);
        }
        return error(`Ferramenta ${name} bloqueada: este perfil é somente leitura (SANKHYA_ALLOW_WRITE=false). Nenhuma chamada foi enviada ao ERP.`);
    }
    if (name === "mge_dbexplorer_query") {
        const problem = sqlProblem(args?.sql);
        if (problem) return error(`Consulta recusada: ${problem} mge_dbexplorer_query aceita somente uma instrução SELECT/WITH. Nenhuma chamada foi enviada ao ERP.`);
    }
    if (CONFIRM_REQUIRED.has(name) && args?.confirm !== true) {
        const { confirm, ...rest } = args || {};
        const preview = {
            dryRun: true,
            message: `Nada foi executado. ${name} grava ou executa rotina no ERP; chame novamente com confirm=true para executar.`,
            tool: name,
            wouldSend: rest
        };
        if (name === "mge_generic_raw_service" && isSaveRecord(rest.serviceName)) {
            preview.guia = saveRecordGuideUri;
            preview.avisos = lintSaveRecordPayload(rest.payload, rest.contentType || "json");
            preview.lembrete = "confirm=true somente com autorização de escrita da fase e no ambiente autorizado.";
        }
        return { content: [{ type: "text", text: JSON.stringify(preview, null, 2) }] };
    }
    return null;
}

const FORBIDDEN = /\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|DROP|ALTER|CREATE|TRUNCATE|RENAME|COMMENT|GRANT|REVOKE|EXEC|EXECUTE|CALL|BEGIN|DECLARE|COMMIT|ROLLBACK|SAVEPOINT|LOCK|FUNCTION|PROCEDURE|INTO)\b/i;

// Remove literais e comentários antes de inspecionar palavras-chave, para que
// 'DELETE' dentro de uma string não bloqueie e um comentário não esconda nada.
function stripLiteralsAndComments(sql) {
    return sql
        .replace(/'(?:[^']|'')*'/g, "''")
        .replace(/"(?:[^"]|"")*"/g, '""')
        .replace(/--[^\n]*/g, " ")
        .replace(/\/\*[\s\S]*?\*\//g, " ");
}

export function sqlProblem(sql) {
    if (typeof sql !== "string" || !sql.trim()) return "SQL vazio.";
    const clean = stripLiteralsAndComments(sql).trim().replace(/;\s*$/, "");
    if (clean.includes(";")) return "mais de uma instrução.";
    if (!/^(SELECT|WITH)\b/i.test(clean)) return "a instrução não começa com SELECT ou WITH.";
    const bad = clean.match(FORBIDDEN);
    if (bad) return `palavra-chave não permitida (${bad[1].toUpperCase()}).`;
    if (/\bFOR\s+UPDATE\b/i.test(clean)) return "FOR UPDATE não é permitido.";
    return null;
}

function error(text) {
    return { isError: true, content: [{ type: "text", text }] };
}
