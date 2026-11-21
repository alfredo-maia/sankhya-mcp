// ───────────────────────── Bearer auth (constant-time) ─────────────────────────
// Dois modos no mesmo Bearer:
//  - LEGADO: token fixo do servidor (SANKHYA_HTTP_TOKEN), comparado em tempo
//    constante. Segue com ?profile + X-Sankhya-Agent-Token (ou perfil estático).
//  - OAUTH: access token do portal (prefixo smcpoauth_). Não é validado aqui —
//    a validação/resolução ocorre no /mcp via POST {PORTAL_URL}/internal/resolve-oauth.
import { timingSafeEqual } from "node:crypto";

const OAUTH_PREFIX = "smcpoauth_";

function originOf(u) {
    try { return new URL(u).origin; } catch { return (u || "").replace(/\/+$/, ""); }
}

function resourceMetadataUrl() {
    // O metadata é servido na RAIZ do domínio do MCP, não sob /mcp.
    const origin = originOf(process.env.MCP_PUBLIC_URL || "");
    return origin ? `${origin}/.well-known/oauth-protected-resource` : "";
}

function wwwAuthenticate() {
    const rm = resourceMetadataUrl();
    return rm ? `Bearer resource_metadata="${rm}"` : "Bearer";
}

export function bearerAuth(expectedToken) {
    const expected = Buffer.from(expectedToken, "utf8");

    return (req, res, next) => {
        const header = req.header("authorization") ?? req.header("Authorization") ?? "";

        if (!header.startsWith("Bearer ")) {
            res.set("WWW-Authenticate", wwwAuthenticate());
            res.status(401).type("application/json").json({
                error: "unauthorized",
                message: "Authorization Bearer obrigatório para chamadas ao MCP Sankhya."
            });
            return;
        }

        const token = header.slice("Bearer ".length).trim();

        // Modo OAuth: deixa passar; a resolução valida o token no portal.
        if (token.startsWith(OAUTH_PREFIX)) {
            req.authMode = "oauth";
            next();
            return;
        }

        // Modo legado: token fixo do servidor, comparação em tempo constante.
        const received = Buffer.from(token, "utf8");
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
            res.set("WWW-Authenticate", wwwAuthenticate());
            res.status(401).type("application/json").json({
                error: "unauthorized",
                message: "Token Bearer inválido."
            });
            return;
        }

        req.authMode = "legacy";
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
