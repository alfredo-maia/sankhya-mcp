// ───────────────────────── Session management ─────────────────────────
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor
// para o arquivo monolítico original).
//
// Nota de modularização (decisão de design, não muda comportamento):
// `cachedSession` é uma binding `let` local a este módulo. Um import ES
// (`import { cachedSession } from "./session.js"`) é uma binding "live" —
// leituras em outros módulos sempre veem o valor atual — mas módulos
// importadores NÃO podem fazer `cachedSession = ...` diretamente (erro de
// sintaxe em ESM: "Assignment to constant variable"/binding somente-leitura).
// O índice monolítico original fazia essa atribuição direta dentro do
// handler de `mge_mobile_login` (login explícito com credenciais
// informadas pelo chamador). Para preservar EXATAMENTE o mesmo efeito
// (sobrescrever a sessão em cache + persistir no cookies file) sem violar
// essa regra do ESM, foi adicionado `setCachedSession()` abaixo — é só um
// setter trivial, nenhuma lógica nova.
import axios from "axios";
import fs from "fs";
import { BASE_URL, SANKHYA_USER, SANKHYA_PASS, COOKIES_PATH, HTTP_TIMEOUT_MS, log } from "./config.js";
import { assertClientVpnActive } from "./vpn-guard.js";
import { isGatewayTransport } from "./gateway.js";

// No modo API Gateway não existe sessão JSESSIONID: só as chamadas de serviço
// (callJson/callXml) passam pelo Gateway. Upload, download de arquivo e log do
// servidor dependem da sessão do login legado e recusam com motivo claro.
export const GATEWAY_SEM_SESSAO = 'Esta operação precisa da sessão do login legado (JSESSIONID), que não existe no modo API Gateway. '
    + 'Pelo API Gateway funcionam as consultas e cadastros; envio e download de arquivo (JAR, DANFE em PDF, exportar/importar tela), '
    + 'log do servidor e login manual só funcionam em cliente cadastrado com login legado.';

let cachedSession = null; // { jsessionid, obtainedAt }
let sessionMutex = null; // Promise guard to avoid parallel logins racing

function setCachedSession(session) {
    cachedSession = session;
}

function getCachedSession() {
    return cachedSession;
}

function readSessionFromCookiesFile() {
    try {
        const cookies = JSON.parse(fs.readFileSync(COOKIES_PATH, "utf8"));
        const js = cookies.find(c => c.name === "JSESSIONID");
        if (js) return js.value;
    } catch (e) { /* noop */ }
    return null;
}

function writeSessionToCookiesFile(jsessionid) {
    let cookies = [];
    try { cookies = JSON.parse(fs.readFileSync(COOKIES_PATH, "utf8")); } catch (e) { cookies = []; }
    let host = new URL(BASE_URL).hostname;
    try { host = new URL(BASE_URL).hostname; } catch (e) { /* keep default */ }

    const requiredPaths = ["/mge", "/mgecom", "/mgeliv", "/placemm", "/conectividademm"];
    const existingPaths = new Set(cookies.filter(c => c.name === "JSESSIONID").map(c => c.path));

    cookies = cookies.map(c => (c.name === "JSESSIONID" ? { ...c, value: jsessionid } : c));
    for (const p of requiredPaths) {
        if (!existingPaths.has(p)) {
            cookies.push({
                name: "JSESSIONID", value: jsessionid, domain: host,
                path: p, expires: -1, httpOnly: false, secure: false, sameSite: "Lax"
            });
        }
    }
    try { fs.writeFileSync(COOKIES_PATH, JSON.stringify(cookies, null, 2)); }
    catch (e) { log({ level: "error", msg: "falha ao persistir cookies", error: e.message }); }
}

async function doLogin() {
    // Não manda a senha deste cliente se a VPN dele não está conectada.
    await assertClientVpnActive();
    const url = `${BASE_URL}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`;
    const payload = {
        serviceName: "MobileLoginSP.login",
        requestBody: {
            NOMUSU: { "$": SANKHYA_USER },
            INTERNO: { "$": SANKHYA_PASS },
            KEEPCONNECTED: { "$": "S" }
        }
    };
    const r = await axios.post(url, payload, {
        headers: { "Content-Type": "application/json;charset=UTF-8", "Accept": "application/json" },
        timeout: HTTP_TIMEOUT_MS
    });
    const jsess = r.data?.responseBody?.jsessionid?.["$"];
    if (!jsess || String(r.data?.status) !== "1") {
        log({ level: "error", msg: "login Sankhya falhou", response: r.data });
        throw new Error(`Falha no login Sankhya (usuário ${SANKHYA_USER}): ${JSON.stringify(r.data)}`);
    }
    cachedSession = { jsessionid: jsess, obtainedAt: Date.now() };
    writeSessionToCookiesFile(jsess);
    log({ level: "info", msg: "login realizado com sucesso", user: SANKHYA_USER });
    return jsess;
}

// Serializes concurrent login attempts so parallel tool calls don't race
// and burn multiple sessions when the current one just expired.
async function getSession(forceNew = false) {
    if (isGatewayTransport()) throw new Error(GATEWAY_SEM_SESSAO);
    if (!forceNew && cachedSession) return cachedSession.jsessionid;
    if (!forceNew) {
        const fromFile = readSessionFromCookiesFile();
        if (fromFile) {
            cachedSession = { jsessionid: fromFile, obtainedAt: Date.now() };
            return fromFile;
        }
    }
    if (!sessionMutex) {
        sessionMutex = doLogin().finally(() => { sessionMutex = null; });
    }
    return sessionMutex;
}

// Heuristics to detect an expired/invalid Sankhya session from a response body.
function looksLikeSessionExpired(data) {
    if (typeof data === "string") {
        if (/<html/i.test(data) && /login|sess(a|ã)o/i.test(data)) return true;
        // Respostas XML de serviço (callXml) também podem vir como
        // <serviceResponse status="3">...<statusMessage><![CDATA[Não autorizado.]]>...
        // (o "ã" pode chegar em mojibake ISO-8859-1/UTF-8), sem nenhuma tag <html>.
        const statusMatch = data.match(/<serviceResponse[^>]*\sstatus="(\d+)"/i);
        if (statusMatch && statusMatch[1] === "3") {
            const msgMatch = data.match(/<statusMessage>[^]*?<!\[CDATA\[([^\]]*)\]\]>/i) || data.match(/<statusMessage>([^<]*)<\/statusMessage>/i);
            // O Sankhya manda a mensagem em base64 com quebra de linha no fim; sem trim
            // o teste de tamanho falhava e a sessão expirada passava despercebida.
            let msg = msgMatch ? msgMatch[1].trim() : "";
            // Verifica se é Base64 "Não autorizado." ("TuNvIGF1dG9yaXphZG8u" ou similar)
            if (msg && !msg.includes(' ') && msg.length % 4 === 0) {
                try { msg = Buffer.from(msg, 'base64').toString('latin1'); } catch(e){}
            }
            if (!msg || /autorizad|sess(a|ã|.)o.*(expirad|inv[aá]lid)|n[aã]o autenticado|usu[aá]rio.*n[aã]o.*logado|token.*expirad/i.test(msg)) return true;
        }
        return false;
    }
    if (data && typeof data === "object") {
        const msg = String(data.statusMessage || data.responseBody?.statusMessage || "");
        // Nota: a resposta do Sankhya vem em ISO-8859-1 e o axios decodifica como UTF-8,
        // então acentos chegam como mojibake (ex: "N�o autorizado."). Por isso o teste
        // evita depender de caracteres acentuados e casa em substrings ASCII estáveis.
        if (/autorizad|sess(a|ã|.)o.*(expirad|inv[aá]lid)|n[aã]o autenticado|usu[aá]rio.*n[aã]o.*logado|token.*expirad/i.test(msg)) return true;
        if (String(data.status) === "3" && /autoriz/i.test(msg)) return true;
    }
    return false;
}

function isSuccessStatus(data) {
    if (data && typeof data === "object" && "status" in data) {
        return String(data.status) === "1";
    }
    return true; // XML/plain-text responses: caller inspects the body itself
}

function extractErrorMessage(data) {
    if (data && typeof data === "object") {
        return data.statusMessage || data.responseBody?.statusMessage || null;
    }
    return null;
}

export {
    doLogin,
    getSession,
    getCachedSession,
    setCachedSession,
    readSessionFromCookiesFile,
    writeSessionToCookiesFile,
    looksLikeSessionExpired,
    isSuccessStatus,
    extractErrorMessage
};
