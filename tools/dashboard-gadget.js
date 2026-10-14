// Tools: mge_dashboard_get_layout, mge_gadget_download_xml
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callJson, callXml, errorResult, textResult, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_dashboard_get_layout",
    description: "Lê o LAYOUT completo (XML) de um Dashboard existente via DynaDashboardBuilderSP.getLayout (br.com.sankhya.core.cfg.DashboardBuilder). Retorna a estrutura de containers (orientação H/V, tamanhoRelativo) e a lista de Gadgets (NUGDG) posicionados no painel, ligados pela tabela-ponte TSIDLG. Somente leitura — use mge_dbexplorer_query em TSIDSB para descobrir o NUDSB de um dashboard pelo TITULO.",
    inputSchema: {
        type: "object",
        properties: {
            NUDSB: { type: "number", description: "Número único do Dashboard (TSIDSB.NUDSB) cujo layout XML será extraído." }
        },
        required: ["NUDSB"]
    }
},
    handler: async (args) => {
    if (!args.NUDSB) return errorResult("NUDSB é obrigatório (número único do Dashboard em TSIDSB).");
    try {
        const dsbRes = await callXml("DynaDashboardBuilderSP.getLayout", wrapServiceRequest("DynaDashboardBuilderSP.getLayout", `<param NUDSB="${xmlEscape(args.NUDSB)}" />`));
        const body = dsbRes?.data ?? dsbRes;
        return textResult(`XML do Dashboard (NUDSB=${args.NUDSB}):\n${typeof body === "object" ? JSON.stringify(body, null, 2) : body}`);
    } catch (e) {
        return errorResult(`Falha ao obter layout do Dashboard NUDSB=${args.NUDSB}: ${e.message}`);
    }
    }
  },
  {
    definition: {
    name: "mge_gadget_download_xml",
    description: "Extrai a definição XML completa (coluna CONFIG) de um Gadget individual (TSIGDG), equivalente ao botão 'Download XML' do Gadget Builder (br.com.sankhya.core.cfg.GadgetBuilder). O XML retornado descreve o(s) <level> do gadget e o componente visual usado em cada nível: <grid> (tabela), <chart type='pie'|'column'|'bar'|'line'> (gráficos), <simple-value> (indicador/card) ou <html5> (componente HTML5 customizado), além de <prompt-parameters>, <args> de transição de nível (drill-down) e expressões SQL com variáveis (:PERIODO.INI, :STP_CODEMP etc). Somente leitura — use mge_dbexplorer_query em TSIGDG para descobrir o NUGDG pelo TITULO.",
    inputSchema: {
        type: "object",
        properties: {
            NUGDG: { type: "number", description: "Número único do Gadget (TSIGDG.NUGDG) cujo XML de configuração será extraído." }
        },
        required: ["NUGDG"]
    }
},
    handler: async (args) => {
    if (!args.NUGDG) return errorResult("NUGDG é obrigatório (número único do Gadget em TSIGDG).");
    try {
        const gadRes = await callJson("DbExplorerSP.executeQuery", { sql: `SELECT CONFIG, TITULO FROM TSIGDG WHERE NUGDG = ${Number(args.NUGDG)}` });
        const rows = gadRes?.data?.responseBody?.rows || gadRes?.responseBody?.rows || [];
        if (rows.length === 0) return errorResult(`Nenhum Gadget encontrado com NUGDG=${args.NUGDG}.`);
        const [xmlConfig, gadTitle] = rows[0];
        return textResult(`=== TÍTULO: ${gadTitle} (NUGDG=${args.NUGDG}) ===\n${xmlConfig}`);
    } catch (e) {
        return errorResult(`Falha ao extrair XML do Gadget NUGDG=${args.NUGDG}: ${e.message}`);
    }
    }
  }
];
