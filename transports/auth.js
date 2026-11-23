// ───────────────────────── Autenticação (só portal) ─────────────────────────
// Toda conexão se identifica com um token emitido pelo portal, no Bearer:
//  - token de agente  (prefixo smcp_):      criado em Tokens no portal;
//  - access token OAuth (prefixo smcpoauth_): emitido no fluxo OAuth
//    (ChatGPT/claude.ai).
// O token é validado pelo portal ao abrir a sessão (my-clients/resolve); este
// middleware só identifica o tipo e rejeita cedo o que não é token do portal.
//
// Compatibilidade de transição: configurações geradas antes do token único
// mandavam o token de agente em X-Sankhya-Agent-Token (e o antigo token fixo do
// servidor no Bearer). Esse header ainda é aceito como identidade quando o
// Bearer não é um token do portal; o valor do Bearer, nesse caso, é ignorado.
// O token fixo do servidor (SANKHYA_HTTP_TOKEN) e os perfis estáticos foram
// descontinuados.
import { createHash } from "node:crypto";

export const OAUTH_PREFIX = "smcpoauth_";
export const AGENT_PREFIX = "smcp_";

function originOf(u) {
    try { return new URL(u).origin; } catch { return (u || "").replace(/\/+$/, ""); }
}

function resourceMetadataUrl() {
    // O metadata é servido na RAIZ do domínio do MCP, não sob /mcp.
    const origin = originOf(process.env.MCP_PUBLIC_URL || "");
    return origin ? `${origin}/.well-known/oauth-protected-resource` : "";
}

export function wwwAuthenticate() {
    const rm = resourceMetadataUrl();
    return rm ? `Bearer resource_metadata="${rm}"` : "Bearer";
}

export function rejectUnauthorized(res, message) {
    res.set("WWW-Authenticate", wwwAuthenticate());
    res.status(401).type("application/json").json({ error: "unauthorized", message });
}

const hashOf = (token) => createHash("sha256").update(token).digest("hex");

/**
 * Identidade da requisição a partir dos headers.
 * @returns {{ kind: 'agent'|'oauth', token: string, hash: string } | { error: string }}
 */
export function identityOf(req) {
    const auth = req.header("authorization") ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
    const legacyHeader = String(req.header("x-sankhya-agent-token") ?? "").trim();

    if (bearer.startsWith(OAUTH_PREFIX)) {
        return { kind: "oauth", token: bearer, hash: hashOf(bearer) };
    }
    if (bearer.startsWith(AGENT_PREFIX)) {
        if (legacyHeader && legacyHeader !== bearer) {
            return { error: "Dois tokens diferentes na conexão (Authorization e X-Sankhya-Agent-Token). Use só Authorization: Bearer <seu token do portal> e remova o X-Sankhya-Agent-Token." };
        }
        return { kind: "agent", token: bearer, hash: hashOf(bearer) };
    }
    if (legacyHeader.startsWith(AGENT_PREFIX)) {
        return { kind: "agent", token: legacyHeader, hash: hashOf(legacyHeader) };
    }
    return { error: "Token ausente ou inválido. Use Authorization: Bearer <seu token do portal (smcp_...)>. Gere o token no portal, em Tokens." };
}

/** Middleware: exige um token do portal e anota req.identity. */
export function portalAuth() {
    return (req, res, next) => {
        const id = identityOf(req);
        if (id.error) {
            rejectUnauthorized(res, id.error);
            return;
        }
        req.identity = id;
        next();
    };
}

// ───────────────────────── OAuth discovery (RFC 9728) ─────────────────────────
// O MCP é um Resource Server: publica o metadata de recurso protegido apontando
// para o Authorization Server (o portal). Os conectores (ChatGPT/claude.ai)
// descobrem o AS por aqui e fazem o fluxo OAuth lá.
export function attachProtectedResourceMetadata(app) {
    app.get("/.well-known/oauth-protected-resource", (_req, res) => {
        const resource = (process.env.MCP_PUBLIC_URL || "").replace(/\/+$/, "");
        const as = (process.env.PORTAL_PUBLIC_URL || "").replace(/\/+$/, "");
        if (!resource || !as) {
            res.status(503).type("application/json").json({
                error: "oauth_not_configured",
                message: "Defina MCP_PUBLIC_URL e PORTAL_PUBLIC_URL para habilitar OAuth."
            });
            return;
        }
        res.type("application/json").json({
            resource,
            authorization_servers: [as],
            bearer_methods_supported: ["header"],
            scopes_supported: ["mcp"],
        });
    });
}
