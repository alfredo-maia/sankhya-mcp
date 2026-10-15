// ───────────────────────── Bearer auth (constant-time) ─────────────────────────
// Espelha o padrão do MCP "Ajuda Sankhya" (porta 3105): Authorization: Bearer <token>
// comparado com timingSafeEqual para evitar timing attack na comparação de string.
import { timingSafeEqual } from "node:crypto";

export function bearerAuth(expectedToken) {
    const expected = Buffer.from(expectedToken, "utf8");

    return (req, res, next) => {
        const header = req.header("authorization") ?? req.header("Authorization") ?? "";

        if (!header.startsWith("Bearer ")) {
            res.status(401).type("application/json").json({
                error: "unauthorized",
                message: "Authorization Bearer obrigatório para chamadas ao MCP Sankhya."
            });
            return;
        }

        const received = Buffer.from(header.slice("Bearer ".length).trim(), "utf8");

        if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
            res.status(401).type("application/json").json({
                error: "unauthorized",
                message: "Token Bearer inválido."
            });
            return;
        }

        next();
    };
}

const OAUTH_PATHS = [
    "/register",
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
    "/authorize",
    "/token"
];

export function attachOauthRejection(app) {
    for (const p of OAUTH_PATHS) {
        app.all(p, (_req, res) => {
            res.status(404).type("application/json").json({
                error: "not_supported",
                message: "MCP Sankhya usa Bearer token, não OAuth."
            });
        });
    }
}
