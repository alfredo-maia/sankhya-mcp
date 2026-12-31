// URL e ALLOW_WRITE vêm do mcp.json (env do processo). Não sobrescrever:
// homolog :8380 write=true; produção :8180 — o Cursor define SANKHYA_ALLOW_WRITE.
//
// Orquestrador do servidor MCP Sankhya MGE. Este arquivo NÃO contém lógica
// de negócio: cria o Server MCP, agrega os módulos de core/ e tools/, e faz
// o dispatch de ListTools/CallTool. Toda a lógica real (login, HTTP, schemas
// e handlers de cada tool) vive em core/*.js e tools/*.js — ver
// index.js.bak-pre-refactor para o arquivo monolítico original antes desta
// reorganização estrutural (nenhum comportamento foi alterado).
import { executarFerramenta } from './core/gravacao-sem-resposta.js';
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { MAX_MCP_MESSAGE_BYTES } from "./core/upload-limits.js";
import { listResources, readResource } from "./core/resources.js";

import { log, ALLOW_WRITE } from "./core/config.js";
import { visibleTools, checkCall } from "./core/tool-policy.js";

import dbexplorerCrudTools from "./tools/dbexplorer-crud.js";
import crudResumoTools from "./tools/crud-resumo.js";
import relatorioTools from "./tools/relatorio.js";
import segundaViaTools from "./tools/segunda-via.js";
import vendasTools from "./tools/vendas.js";
import dicionarioDadosTools from "./tools/dicionario-dados.js";
import dashboardGadgetTools from "./tools/dashboard-gadget.js";
import menuTools from "./tools/menu.js";
import telasTools from "./tools/telas.js";
import moduloJavaTools from "./tools/modulo-java.js";
import moduleActivationTools from "./tools/module-activation.js";
import servidorLogTools from "./tools/servidor-log.js";
import eventosTools from "./tools/eventos.js";
import botoesTools from "./tools/botoes.js";
import acoesAgendadasTools from "./tools/acoes-agendadas.js";
import preferenciasTools from "./tools/preferencias.js";
import nfeDmexeTools from "./tools/nfe-dmexe.js";
import notaMdeTools from "./tools/nota-mde.js";
import notaExcluirTools from "./tools/nota-excluir.js";
import genericTools from "./tools/generic.js";
import construtorTelasTools from "./tools/construtor-telas.js";
import construtorTelasCrudTools from "./tools/construtor-telas-crud.js";
import guiasTools from "./tools/guias.js";
import certificacaoTools from "./tools/certificacao.js";
import modulosTools from "./tools/modulos.js";
import gatewayTools from "./tools/gateway.js";
import { SERVER_INSTRUCTIONS, dicaPara } from "./core/guias.js";

// Ordem preservada da lista original do ListToolsRequestSchema no
// monolito (Login/sessão -> Dashboards/Gadgets -> Leitura -> ... ), só que
// agrupada por módulo de domínio em vez de um array único de 48 entradas
// escritas inline.
const allTools = [
    ...guiasTools,
    ...genericTools,
    ...dashboardGadgetTools,
    ...dbexplorerCrudTools,
    ...crudResumoTools,
    ...relatorioTools,
    ...segundaViaTools,
    ...certificacaoTools,
    ...vendasTools,
    ...dicionarioDadosTools,
    ...menuTools,
    ...telasTools,
    ...construtorTelasTools,
    ...construtorTelasCrudTools,
    ...moduloJavaTools,
    ...moduleActivationTools,
    ...servidorLogTools,
    ...modulosTools,
    ...eventosTools,
    ...botoesTools,
    ...acoesAgendadasTools,
    ...preferenciasTools,
    ...nfeDmexeTools,
    ...notaMdeTools,
    ...notaExcluirTools,
    ...gatewayTools
];

// Índice nome -> { definition, handler } para dispatch O(1) no CallTool.
const toolsByName = new Map(allTools.map(t => [t.definition.name, t]));

// ───────────────────────── MCP server ─────────────────────────
const server = new Server(
    { name: "sankhya_mge_mcp", version: "2.2.0" },
    { capabilities: { tools: {}, resources: {} }, instructions: SERVER_INSTRUCTIONS }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => listResources());
server.setRequestHandler(ReadResourceRequestSchema, async (request) => readResource(request.params.uri));

server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: visibleTools(allTools, ALLOW_WRITE) };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args = request.params.arguments || {};
    log({ level: "info", msg: "tool_call", tool: toolName, args });

    const tool = toolsByName.get(toolName);
    if (!tool) {
        return { isError: true, content: [{ type: "text", text: `Tool ${toolName} ainda não implementada no handler.` }] };
    }

    const blocked = checkCall(toolName, args, ALLOW_WRITE, process.env.SANKHYA_READONLY_REASON || '');
    if (blocked) {
        log({ level: "warn", msg: "tool_call_policy", tool: toolName, blocked: blocked.isError === true, dryRun: !blocked.isError });
        return blocked;
    }

    try {
        return await executarFerramenta(toolName, async () => comDica(await tool.handler(args)));
    } catch (e) {
        const detail = e.response ? JSON.stringify(e.response.data) : e.message;
        log({ level: "error", msg: "tool_call_failed", tool: toolName, error: detail });
        return comDica({ isError: true, content: [{ type: "text", text: `Erro ao executar ${toolName}: ${detail}` }] });
    }
});

// Erro conhecido do Sankhya → acrescenta o caminho certo (DICA_MCP) no próprio resultado,
// que é quando a LLM mais precisa da instrução.
function comDica(result) {
    const texto = (result?.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
    const dica = dicaPara(texto);
    return dica ? { ...result, content: [...result.content, { type: "text", text: dica }] } : result;
}

const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: MAX_MCP_MESSAGE_BYTES });
await server.connect(transport);
console.error("Sankhya MGE Full MCP Server v2.2.0 running on stdio");
