// Proxy/cliente para o MCP remoto "sankhya-ajuda" (Help Center, somente leitura).
//
// O gateway (http-server) agrega as ~13 ferramentas READ-ONLY de ajuda
// (prefixo `sankhya_ajuda_*`) servidas por https://ajuda.aponta.cloud/ (Bearer).
// Este módulo é o cliente: mantém um Client singleton lazy sobre
// StreamableHTTPClientTransport e expõe uma API pequena que o http-server importa
// e chama, liberada por empresa.
//
// Contrato: ajudaToolDefs() é BEST-EFFORT e NUNCA lança (retorna [] em qualquer
// erro); callAjuda() PODE lançar (o http-server faz try/catch). Nada de token em log.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { readFileSync } from 'node:fs';

const AJUDA_PREFIX = 'sankhya_ajuda_';
const DEFAULT_URL = 'https://ajuda.aponta.cloud/';

// Fábrica do Client conectado. Sobrescrevível em teste para mockar o transporte
// sem rede real (ver __setClientFactory/__reset abaixo).
let _makeClient = defaultMakeClient;

let _client = null; // singleton conectado, reusado entre chamadas
let _toolDefsCache = null; // cache das defs de listTools

// ── Config lida em runtime (não no load) ──────────────────────────────────────

function readToken() {
    const direct = process.env.SANKHYA_AJUDA_TOKEN;
    if (direct && direct.trim()) return direct.trim();
    const file = process.env.SANKHYA_AJUDA_TOKEN_FILE;
    if (file && file.trim()) {
        try {
            return readFileSync(file.trim(), 'utf8').trim();
        } catch {
            return '';
        }
    }
    return '';
}

function ajudaUrl() {
    const u = process.env.SANKHYA_AJUDA_URL;
    return u && u.trim() ? u.trim() : DEFAULT_URL;
}

// ── API pública (nomes exatos — o http-server depende deles) ──────────────────

// boolean: habilitado só quando ligado por infra E há URL E há token.
export function ajudaEnabled() {
    return process.env.SANKHYA_AJUDA_ENABLE === 'true' && !!ajudaUrl() && !!readToken();
}

// boolean: a ferramenta pertence ao MCP de ajuda?
export function isAjudaTool(name) {
    return typeof name === 'string' && name.startsWith(AJUDA_PREFIX);
}

// Promise<ToolDef[]>: listTools do ajuda (cacheado). BEST-EFFORT: [] em QUALQUER
// erro, nunca lança. Desligado => [] imediato, sem tocar a rede.
export async function ajudaToolDefs() {
    if (_toolDefsCache) return _toolDefsCache;
    if (!ajudaEnabled()) return [];
    try {
        const client = await getAjudaClient();
        const res = await client.listTools();
        const defs = res && Array.isArray(res.tools) ? res.tools : [];
        _toolDefsCache = defs;
        return defs;
    } catch (err) {
        dropClient();
        process.stderr.write(`[ajuda-proxy] listTools falhou: ${errMsg(err)}\n`);
        return [];
    }
}

// Promise<CallToolResult>: encaminha a chamada ao ajuda (shape MCP {content,...}).
// PODE lançar em erro de transporte; tenta 1 reconexão antes de propagar.
export async function callAjuda(name, args) {
    let client = await getAjudaClient();
    try {
        return await client.callTool({ name, arguments: args });
    } catch (err) {
        // Uma reconexão: descarta o singleton e tenta de novo. Se falhar, propaga.
        dropClient();
        client = await getAjudaClient();
        return await client.callTool({ name, arguments: args });
    }
}

// ── Interno ───────────────────────────────────────────────────────────────────

async function defaultMakeClient() {
    const token = readToken();
    const transport = new StreamableHTTPClientTransport(new URL(ajudaUrl()), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client(
        { name: 'sankhya-mcp-ajuda-proxy', version: '1.0.0' },
        { capabilities: {} },
    );
    await client.connect(transport);
    return client;
}

// Conecta uma vez, reusa. Em erro de conexão descarta o singleton (reconecta na
// próxima). Não cacheia a promise em voo para manter o controle de descarte simples.
async function getAjudaClient() {
    if (_client) return _client;
    try {
        _client = await _makeClient();
        return _client;
    } catch (err) {
        _client = null;
        throw err;
    }
}

function dropClient() {
    const old = _client;
    _client = null;
    _toolDefsCache = null;
    if (old && typeof old.close === 'function') {
        try {
            const r = old.close();
            if (r && typeof r.catch === 'function') r.catch(() => {});
        } catch {
            /* best-effort */
        }
    }
}

function errMsg(err) {
    if (!err) return 'erro desconhecido';
    return typeof err === 'string' ? err : err.message || String(err);
}

// ── Pontos de injeção para teste (não usados em produção) ─────────────────────

export function __setClientFactory(fn) {
    _makeClient = typeof fn === 'function' ? fn : defaultMakeClient;
}

export function __reset() {
    dropClient();
    _makeClient = defaultMakeClient;
}
