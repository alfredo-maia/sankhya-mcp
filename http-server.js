// ───────────────────────── MCP HTTP Gateway (Caminho B) ─────────────────────────
// Expõe o sankhya_mcp via HTTPS (Streamable HTTP, Bearer token) para daemons
// remotos do Multica que não têm acesso ao filesystem/VPN local da VPS.
//
// Arquitetura: este processo NÃO reimplementa a lógica de negócio nem toca
// em core/config.js diretamente (que resolve credenciais via binding de
// módulo fixada na inicialização do processo — um processo = um target).
// Em vez disso, cada sessão HTTP spawna/reusa um processo filho
// `node index.js` com SANKHYA_TARGET correto como variável de ambiente, e
// conversa com ele via StdioClientTransport do próprio MCP SDK, repassando
// (proxy transparente) as chamadas JSON-RPC para o StreamableHTTPServerTransport
// do lado do cliente remoto. Zero duplicação de lógica, zero risco de misturar
// credenciais entre clientes — cada target roda isolado no seu processo.
import "dotenv/config";
import express from "express";
import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { falhaDeLogin } from "./core/login-block.js";
import { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import path from "path";
import { fileURLToPath } from "url";

import { HTTP_BODY_LIMIT, MAX_MCP_MESSAGE_BYTES, MAX_JAR_BYTES, BODY_LIMIT_ALERT } from "./core/upload-limits.js";
import { bearerAuth, attachProtectedResourceMetadata } from "./transports/auth.js";
import { resolveAgentAccess } from './agent-profiles.js';
import { resolveViaOAuth } from './core/portal-resolve.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_JS = path.join(__dirname, "index.js");

const PORT = Number(process.env.SANKHYA_HTTP_PORT || 3107);
const HOST = process.env.SANKHYA_HTTP_HOST || "127.0.0.1";
const AUTH_TOKEN = process.env.SANKHYA_HTTP_TOKEN;
const VALID_TARGETS = new Set(["SOCIAL", "RM", "AM"]);
const SESSION_IDLE_TIMEOUT_MS = Number(process.env.SANKHYA_HTTP_SESSION_IDLE_MS || 30 * 60 * 1000);

if (!AUTH_TOKEN) {
    console.error("[FATAL] SANKHYA_HTTP_TOKEN não definido. Defina no .env antes de iniciar o gateway HTTP.");
    process.exit(1);
}

// Pool de clientes MCP "upstream" (1 processo filho index.js por target+env,
// reaproveitado entre sessões HTTP concorrentes do mesmo target).
const upstreamPool = new Map(); // key: `${target}:${env}` -> { client, transport }

function upstreamKey(target, env) {
    return `${target}:${env || "prod"}`;
}

async function getUpstreamClient(target, env, agentAccess) {
    const key = agentAccess?.key || upstreamKey(target, env);
    if (upstreamPool.has(key)) return upstreamPool.get(key);

    const childEnv = { ...process.env, SANKHYA_TARGET: target, SANKHYA_PROFILE: '',
        // O gateway atende vários bancos: nunca herdar o tipo global de outro target.
        SANKHYA_DB_TYPE: process.env[`SANKHYA_${target}_${String(env || 'prod').toUpperCase()}_DB_TYPE`] || '' };
    if (target === "AM" || target === "SOCIAL") {
        childEnv.SANKHYA_INFISICAL_ENV = env || "prod";
        childEnv.SANKHYA_ACCESS_MODE = env === "dev" ? "INTERNAL" : "REMOTE";
    }
    if (agentAccess) Object.assign(childEnv, agentAccess.env);
    // Full access combinado com SANKHYA_ALLOW_WRITE herdado do ambiente do
    // gateway (decisão do usuário: exposição externa com leitura+escrita).

    const transport = new StdioClientTransport({
        command: "node",
        args: [INDEX_JS],
        env: childEnv,
        stderr: "pipe",
        maxBufferSize: MAX_MCP_MESSAGE_BYTES
    });
    const client = new Client({ name: "sankhya-mcp-http-gateway", version: "1.0.0" }, { capabilities: {} });
    await client.connect(transport);

    transport.stderr?.on("data", (chunk) => {
        process.stderr.write(`[upstream ${key}] ${chunk}`);
    });

    const entry = { client, transport };
    upstreamPool.set(key, entry);
    console.error(`[gateway] upstream iniciado para target=${target} env=${env || "prod"}`);
    return entry;
}

// ───────────────────────── Express app ─────────────────────────
const app = express();
app.use(express.json({ limit: HTTP_BODY_LIMIT }));
app.use((error, _req, res, next) => {
    if (error.type !== "entity.too.large") return next(error);
    res.status(413).json({ jsonrpc: "2.0", id: null, error: {
        code: -32000, message: BODY_LIMIT_ALERT,
        data: { codigo: "HTTP_BODY_TOO_LARGE", limiteJarBytes: MAX_JAR_BYTES, recebidaPeloHandler: false }
    } });
});

app.get("/health", (_req, res) => {
    res.json({
        status: "ok",
        service: "sankhya-mcp-http-gateway",
        upstreams: [...upstreamPool.keys()],
        validTargets: [...VALID_TARGETS]
    });
});

attachProtectedResourceMetadata(app);

const auth = bearerAuth(AUTH_TOKEN);

// Map<sessionId, { server, transport, target, env, lastActivityAt }>
const sessions = new Map();

async function buildMcpServerFor(target, env, agentAccess) {
    const { client: upstream } = await getUpstreamClient(target, env, agentAccess);
    let loginBlocked;

    const server = new Server(
        { name: `sankhya_mcp_http_${target.toLowerCase()}`, version: "1.0.0" },
        // Repassa as instructions do servidor stdio: é o texto que o cliente põe no prompt do agente.
        { capabilities: { tools: {}, resources: {} }, instructions: upstream.getInstructions?.() }
    );

    server.setRequestHandler(ListResourcesRequestSchema, async (request) => upstream.listResources(request.params));
    server.setRequestHandler(ReadResourceRequestSchema, async (request) => upstream.readResource(request.params));

    server.setRequestHandler(ListToolsRequestSchema, async () => {
        const result = await upstream.listTools();
        return result;
    });

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
        if (agentAccess && loginBlocked) return { isError: true, content: [{ type: 'text', text: loginBlocked }] };
        if (agentAccess && request.params.name === 'mge_mobile_login' && Object.keys(request.params.arguments || {}).length) {
            return { isError: true, content: [{ type: 'text', text: 'Use somente as credenciais configuradas no Environment do agente; não informar usuário ou senha nos argumentos.' }] };
        }
        const result = await upstream.callTool({ name: request.params.name, arguments: request.params.arguments || {} });
        if (!agentAccess) return result;
        const { name, profile } = agentAccess;
        const detail = JSON.stringify(result);
        const context = `MCP=${name}; empresa=${profile.company}; ambiente=${profile.environment}; URL=${profile.url}; usuário=${profile.user}`;
        if (falhaDeLogin(result)) loginBlocked = `${context}; erro=${detail}; aguardar correção confirmada antes de uma nova sessão.`;
        if (result.isError || loginBlocked) return { ...result, content: [{ type: 'text', text: context }, ...result.content] };
        return result;
    });

    return server;
}

app.post("/mcp", auth, async (req, res) => {
    try {
        const sessionId = req.header("mcp-session-id");

        if (sessionId) {
            const entry = sessions.get(sessionId);
            if (!entry) {
                res.status(404).type("application/json").json({ error: "session_not_found", message: "Sessão expirada ou desconhecida." });
                return;
            }
            entry.lastActivityAt = Date.now();
            await entry.transport.handleRequest(req, res, req.body);
            return;
        }

        if (!isInitializeRequest(req.body)) {
            res.status(400).type("application/json").json({ error: "bad_request", message: "Sessão não iniciada. Envie um initialize antes de outras requisições." });
            return;
        }

        const agentAccess =
            req.authMode === 'oauth'
                ? await resolveViaOAuth(req)
                : req.query.profile
                    ? await resolveAgentAccess(req)
                    : null;
        const target = agentAccess ? 'AGENT_ENV' : String(req.query.target || "SOCIAL").toUpperCase();
        const envName = String(req.query.env || "prod").toLowerCase();
        if (!agentAccess && !VALID_TARGETS.has(target)) {
            res.status(400).type("application/json").json({ error: "bad_request", message: `target inválido: ${target}. Use um de ${[...VALID_TARGETS].join(", ")}.` });
            return;
        }

        const mcpServer = await buildMcpServerFor(target, envName, agentAccess);
        const newId = randomUUID();
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => newId,
            onsessioninitialized: (sid) => {
                if (!sessions.has(sid)) {
                    sessions.set(sid, { server: mcpServer, transport, target, env: envName, lastActivityAt: Date.now() });
                }
            }
        });

        transport.onclose = () => {
            if (transport.sessionId) sessions.delete(transport.sessionId);
        };

        sessions.set(newId, { server: mcpServer, transport, target, env: envName, lastActivityAt: Date.now() });
        await mcpServer.connect(transport);
        res.setHeader("Mcp-Session-Id", newId);
        await transport.handleRequest(req, res, req.body);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[gateway] erro em POST /mcp: ${msg}`);
        if (!res.headersSent) {
            res.status(500).type("application/json").json({ error: "internal_error", message: msg });
        }
    }
});

app.get("/mcp", auth, async (req, res) => {
    const sessionId = req.header("mcp-session-id");
    if (!sessionId) {
        res.status(400).type("application/json").json({ error: "bad_request", message: "Header Mcp-Session-Id ausente." });
        return;
    }
    const entry = sessions.get(sessionId);
    if (!entry) {
        res.status(404).type("application/json").json({ error: "session_not_found", message: "Sessão expirada ou desconhecida." });
        return;
    }
    entry.lastActivityAt = Date.now();
    await entry.transport.handleRequest(req, res);
});

app.delete("/mcp", auth, async (req, res) => {
    const sessionId = req.header("mcp-session-id");
    if (!sessionId) {
        res.status(400).type("application/json").json({ error: "bad_request", message: "Header Mcp-Session-Id ausente." });
        return;
    }
    const entry = sessions.get(sessionId);
    if (!entry) {
        res.status(404).type("application/json").json({ error: "session_not_found", message: "Sessão desconhecida." });
        return;
    }
    try { await entry.transport.close(); } catch (e) { /* best-effort */ }
    sessions.delete(sessionId);
    res.status(204).end();
});

// Sweep de sessões HTTP ociosas (não derruba os processos filhos upstream,
// só a sessão/transport do lado do cliente remoto).
setInterval(() => {
    const cutoff = Date.now() - SESSION_IDLE_TIMEOUT_MS;
    for (const [id, entry] of sessions.entries()) {
        if (entry.lastActivityAt < cutoff) {
            entry.transport.close().catch(() => {});
            sessions.delete(id);
            console.error(`[gateway] sessão HTTP ociosa removida: ${id}`);
        }
    }
}, 5 * 60 * 1000).unref();

const httpServer = app.listen(PORT, HOST, () => {
    console.error(`[gateway] sankhya-mcp HTTP gateway rodando em http://${HOST}:${PORT} (targets: ${[...VALID_TARGETS].join(", ")})`);
});

async function shutdown() {
    console.error("[gateway] encerrando...");
    for (const [id, entry] of sessions.entries()) {
        try { await entry.transport.close(); } catch (e) { /* ignore */ }
        sessions.delete(id);
    }
    for (const [key, entry] of upstreamPool.entries()) {
        try { await entry.client.close(); } catch (e) { /* ignore */ }
        upstreamPool.delete(key);
    }
    httpServer.close(() => process.exit(0));
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
