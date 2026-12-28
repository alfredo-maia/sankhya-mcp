// ───────────────────────── Config (Infisical-first, env-driven fallback) ─────────────────────────
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor
// para o arquivo monolítico original). Resolve BASE_URL/SANKHYA_USER/SANKHYA_PASS
// buscando primeiro no Infisical (self-hosted) e caindo no .env local se o
// Infisical estiver indisponível ou não configurado.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const envTarget = process.env.SANKHYA_TARGET || "SOCIAL";

// Identidade de máquina do Infisical (projeto "hermes-agent"). Se as duas
// variáveis não estiverem definidas, ou se a busca falhar por qualquer
// motivo (rede, auth, projeto fora do ar), caímos silenciosamente no .env
// local — o MCP nunca deixa de iniciar por causa do Infisical estar fora.
const INFISICAL_SITE_URL = process.env.INFISICAL_SITE_URL || "https://secrets.dmtecnologia.cloud";
const INFISICAL_CLIENT_ID = process.env.INFISICAL_CLIENT_ID;
const INFISICAL_CLIENT_SECRET = process.env.INFISICAL_CLIENT_SECRET;

// IDs de projeto fixos (não são segredo, só identificadores do Infisical).
const INFISICAL_PROJECTS = {
    SOCIAL: { projectId: "a663d876-1f51-47fd-a8a4-f8495d1f8c7d", environment: process.env.SANKHYA_INFISICAL_ENV || "prod" },
    RM: { projectId: "03cbcb4e-f308-4666-a1ce-36b0bbd05ff3", environment: "prod" },
    AM: { projectId: "d7ff99f2-451e-4400-a602-7f270f99d17a", environment: process.env.SANKHYA_INFISICAL_ENV || "prod" }
};

async function loadFromInfisical() {
    if (!INFISICAL_CLIENT_ID || !INFISICAL_CLIENT_SECRET) return null;
    const projectCfg = INFISICAL_PROJECTS[envTarget];
    if (!projectCfg) return null;
    try {
        const { InfisicalSDK } = await import("@infisical/sdk");
        const client = new InfisicalSDK({ siteUrl: INFISICAL_SITE_URL });
        await client.auth().universalAuth.login({ clientId: INFISICAL_CLIENT_ID, clientSecret: INFISICAL_CLIENT_SECRET });
        const secrets = await client.secrets().listSecretsWithImports({
            projectId: projectCfg.projectId,
            environment: projectCfg.environment,
            expandSecretReferences: true,
            includeImports: true
        });
        const map = {};
        for (const s of secrets) map[s.secretKey] = s.secretValue;

        if (envTarget === "RM") {
            if (!map.SANKHYA_MOTA_USER || !map.SANKHYA_MOTA_PASS) return null;
            return {
                BASE_URL: map.SANKHYA_MOTA_BASE_URL || "https://snkprd.refrigeracaomota.com.br",
                SANKHYA_USER: map.SANKHYA_MOTA_USER,
                SANKHYA_PASS: map.SANKHYA_MOTA_PASS
            };
        }
        if (envTarget === "AM") {
            // AM (AMSOUZA): ambiente escolhido via SANKHYA_INFISICAL_ENV (dev=homolog, prod=produção).
            const amEnv = projectCfg.environment.toUpperCase();
            const user = map[`SNK_AM_${amEnv}_USER`];
            const pass = map[`SNK_AM_${amEnv}_PASS`];
            const url = map[`SNK_AM_${amEnv}_URL`];
            if (!user || !pass) return null;
            return {
                BASE_URL: url || process.env.SANKHYA_BASE_URL,
                SANKHYA_USER: user,
                SANKHYA_PASS: pass
            };
        }
        // SOCIAL: escolhe REMOTE (domínio público) ou INTERNAL (VPN) via SANKHYA_ACCESS_MODE.
        const mode = (process.env.SANKHYA_ACCESS_MODE || "REMOTE").toUpperCase();
        const user = map[`SNK_SOCIAL_${mode}_USER`];
        const pass = map[`SNK_SOCIAL_${mode}_PASS`];
        const url = map[`SNK_SOCIAL_${mode}_URL`];
        if (!user || !pass) return null;
        return {
            BASE_URL: url || process.env.SANKHYA_BASE_URL || "http://192.168.100.99:8380",
            SANKHYA_USER: user,
            SANKHYA_PASS: pass
        };
    } catch (e) {
        console.error(`[infisical] falha ao buscar segredos, usando fallback .env: ${e.message}`);
        return null;
    }
}

// Fallback local (.env) — nunca contém a senha LUCAS/Mota em texto puro mais;
// precisa vir de SANKHYA_MOTA_PASS no .env OU do Infisical.
let BASE_URL = process.env.SANKHYA_BASE_URL || "http://192.168.100.99:8380";
let SANKHYA_USER = process.env.SANKHYA_MGE_USER || "SUP";
let SANKHYA_PASS = process.env.SANKHYA_MGE_PASS;

if (envTarget === "RM") {
    BASE_URL = process.env.SANKHYA_MOTA_BASE_URL || "https://snkprd.refrigeracaomota.com.br";
    SANKHYA_USER = process.env.SANKHYA_MOTA_USER || "LUCAS";
    SANKHYA_PASS = process.env.SANKHYA_MOTA_PASS;
} else if (envTarget === "AM") {
    BASE_URL = process.env.SANKHYA_AM_BASE_URL;
    SANKHYA_USER = process.env.SANKHYA_AM_USER || "SUP";
    SANKHYA_PASS = process.env.SANKHYA_AM_PASS;
}

const infisicalCreds = await loadFromInfisical();
if (infisicalCreds) {
    BASE_URL = infisicalCreds.BASE_URL;
    SANKHYA_USER = infisicalCreds.SANKHYA_USER;
    SANKHYA_PASS = infisicalCreds.SANKHYA_PASS;
    console.error(`[infisical] credenciais carregadas do Infisical para target=${envTarget}`);
} else {
    console.error(`[infisical] usando fallback .env para target=${envTarget} (Infisical indisponível ou não configurado)`);
}

// Modo API Gateway (#141): não há login legado, logo não há senha; as chaves do
// Gateway vêm de SANKHYA_GATEWAY_* e são conferidas na primeira chamada.
const GATEWAY_TRANSPORT = String(process.env.SANKHYA_TRANSPORT || "").trim().toLowerCase() === "gateway";
if (!SANKHYA_PASS && !GATEWAY_TRANSPORT) {
    console.error("[FATAL] Nenhuma credencial disponível (Infisical falhou e variável de ambiente de senha não definida).");
    process.exit(1);
}
const COOKIES_PATH = process.env.SANKHYA_COOKIES_PATH || `/home/hermes/cookies_sankhya_${envTarget.toLowerCase()}.json`;
const LOG_PATH = process.env.SANKHYA_LOG_PATH || path.join(__dirname, "logs", "audit.log");
const ALLOW_WRITE = (process.env.SANKHYA_ALLOW_WRITE || "true").toLowerCase() !== "false";
const HTTP_TIMEOUT_MS = Number(process.env.SANKHYA_HTTP_TIMEOUT_MS || 20000);
const MAX_RELOGIN_RETRIES = 1;

try { fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true }); } catch (e) { /* noop */ }

// No gateway (processo filho por empresa, compartilhado entre usuários) o log não guarda
// SQL, argumentos nem corpos de escrita: a auditoria por usuário fica no portal, cifrada.
const LOG_REDACT = (process.env.SANKHYA_LOG_REDACT || "").toLowerCase() === "true";
const REDACTED_KEYS = new Set(["args", "requestBody", "body", "sql"]);

function log(entry) {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }, (key, value) => {
        if (key === "conteudoBase64") return "[conteúdo binário omitido]";
        if (/^interno$/i.test(key) && value) return "***"; // senha do login do Sankhya
        if (LOG_REDACT && REDACTED_KEYS.has(key) && value != null) {
            const size = typeof value === "string" ? value.length : JSON.stringify(value).length;
            return `[omitido: ${size} caracteres]`;
        }
        return value;
    });
    try { fs.appendFileSync(LOG_PATH, line + "\n"); } catch (e) { /* noop, never break a tool call because logging failed */ }
    // Also echo to stderr so it shows up in MCP client logs during development
    console.error(line);
}

function xmlEscape(v) {
    if (v === undefined || v === null) return "";
    return String(v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

export {
    envTarget,
    BASE_URL,
    SANKHYA_USER,
    SANKHYA_PASS,
    COOKIES_PATH,
    LOG_PATH,
    ALLOW_WRITE,
    HTTP_TIMEOUT_MS,
    MAX_RELOGIN_RETRIES,
    log,
    xmlEscape
};
