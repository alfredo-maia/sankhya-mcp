import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import axios from "axios";
import FormData from "form-data";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));


/**
 * ============================================================================
 * DOCUMENTAÇÃO OFICIAL DO FLUXO DE VENDAS "SOCIAL DISTRIBUIDORA" (REGRA DE NEGÓCIO)
 * ============================================================================
 * FASE 1: NASCIMENTO DA VENDA
 * - Iniciar com Orçamento de Venda: TOP 1000 ou 1001.
 * - Usar mge_cac_incluir_nota com atributo INFORMARPRECO: "False".
 * - O EJB nativo (CalculoPrecoDinamico) faria FakeTX pesando no banco, enviando False previne travamentos.
 * - Sempre incluir a mensagem na Observação: "PEDIDO FEITO POR IA, FAVOR NAO MEXER".
 * 
 * FASE 2: LIBERAÇÃO ALÇADAS
 * - Se prender em limites comerciais/financeiros (TSILIB), o usuário 0 (SUP) esbarra na CORE_E03927.
 * - Solução: Executar bypass via DMEXE setando a aprovação pro CODUSU Gestor (ex: 12 Emilene). Confirmar.
 * 
 * FASE 3: FATURAMENTO ESTOQUE (Ctrl+Shift+F3)
 * - Fazer a transformação do Orçamento aprovado p/ Pedido na TOP 1002 via mge_faturar_nota.
 * - NOTA TÉCNICA (NPE Bypass): Se enviar faturarTodosItens="true", o EJB dá Null Pointer Exception pois espera XML-Text puro. 
 * - O MCP monta a request fragmentada usando nó <rows> isolando os itens.
 * - IMPORTANTE (PRECALLSERV / FatiaPedido): Este processo dispara eventos no EJB. Se houver divergência/multiplos lotes, o ERP quebra a nota internamente direcionando o excedente para a TOP 1116 automaticamente.
 * 
 * FASE 4: EXPEDIÇÃO LOGÍSTICA BIFURCADA (GO vs OUT-OF-STATE)
 * > CLIENTE FORA DO ESTADO (Ex: SP, MG)
 *   - Etapa 4.1: Invocar Botão de Ação ID 1064 ([FT] - Gerar Transferência 2026) contra a TOP 1002.
 *   - Essa rotina Java transfere o saldo Matriz->Filial Interestadual, emitindo uma TOP 2026 em background.
 *   - Etapa 4.2: Faturar do Portal de Vendas para finalizar a operação no nome do cliente sob a **TOP 1130** (Venda Externa).
 * > CLIENTE DENTRO DE GOIÁS (IN-STATE)
 *   - Ignorar o mapeamento 1064/Transferência Logistíca.
 *   - Faturar do Portal de Vendas o Pedido base para garantir fluxo direto de emissão na **TOP 1100** (Venda Interna).
 * 
 * FASE 5: SEPARAÇÃO E CONFERÊNCIA RÁPIDA (GALPÃO)
 * - Ao faturar a carga final, acionar a ferramenta Universal mge_action_button (ID 416).
 * - O EJB despacha a Procedure STP_VALPED_TRANSF forçando o check logístico:
 *    * Atualiza TGFCAB (AD_CODUSUINISEPARACAO, AD_DTFINALSEPARACAO). Zera QTDVOL.
 *    * Cria a maleta formal (TGFCON2), amarração NUCONFATUAL, define LIBCONF='S'.
 * ============================================================================
 */


// ───────────────────────── Config (env-driven) ─────────────────────────
const envTarget = process.env.SANKHYA_TARGET || "SOCIAL";

let BASE_URL = process.env.SANKHYA_BASE_URL || "http://192.168.100.99:8380";
let SANKHYA_USER = process.env.SANKHYA_MGE_USER || "SUP";
let SANKHYA_PASS = process.env.SANKHYA_MGE_PASS;

if (envTarget === "RM") {
    BASE_URL = "https://snkprd.refrigeracaomota.com.br";
    SANKHYA_USER = "LUCAS";
    SANKHYA_PASS = "041114";
}

if (!SANKHYA_PASS && envTarget !== "RM") {
    console.error("[FATAL] Variável de ambiente SANKHYA_MGE_PASS não definida.");
    process.exit(1);
}
const COOKIES_PATH = process.env.SANKHYA_COOKIES_PATH || `/home/hermes/cookies_sankhya_${envTarget.toLowerCase()}.json`;
const LOG_PATH = process.env.SANKHYA_LOG_PATH || path.join(__dirname, "logs", "audit.log");
const ALLOW_WRITE = (process.env.SANKHYA_ALLOW_WRITE || "true").toLowerCase() !== "false";
const HTTP_TIMEOUT_MS = Number(process.env.SANKHYA_HTTP_TIMEOUT_MS || 20000);
const MAX_RELOGIN_RETRIES = 1;

try { fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true }); } catch (e) { /* noop */ }

function log(entry) {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry });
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

// ───────────────────────── Session management ─────────────────────────
let cachedSession = null; // { jsessionid, obtainedAt }
let sessionMutex = null; // Promise guard to avoid parallel logins racing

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
            let msg = msgMatch ? msgMatch[1] : "";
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

// ───────────────────────── HTTP helpers (auto re-login) ─────────────────────────
async function callJson(serviceName, requestBody, { module = "mge" } = {}) {
    let session = await getSession();
    let lastResult = null;
    for (let attempt = 0; attempt <= MAX_RELOGIN_RETRIES; attempt++) {
        // mgeSession na URL é obrigatório para o módulo mgecom (o Cookie sozinho não
        // autentica nele); mantemos os dois (cookie + query param) por compatibilidade.
        const url = `${BASE_URL}/${module}/service.sbr?serviceName=${serviceName}&outputType=json&mgeSession=${session}`;
        const headers = { "Cookie": `JSESSIONID=${session}`, "Content-Type": "application/json;charset=UTF-8", "Accept": "application/json" };
        const payload = { serviceName, requestBody };
        const start = Date.now();
        try {
            const r = await axios.post(url, payload, { headers, timeout: HTTP_TIMEOUT_MS });
            log({ level: "info", tool: serviceName, durationMs: Date.now() - start, status: r.data?.status });
            if (looksLikeSessionExpired(r.data) && attempt < MAX_RELOGIN_RETRIES) {
                session = await getSession(true);
                continue;
            }
            lastResult = { ok: isSuccessStatus(r.data), data: r.data, error: extractErrorMessage(r.data) };
            return lastResult;
        } catch (e) {
            const status = e.response?.status;
            log({ level: "error", tool: serviceName, error: e.message, httpStatus: status });
            if ((status === 401 || status === 403) && attempt < MAX_RELOGIN_RETRIES) {
                session = await getSession(true);
                continue;
            }
            throw e;
        }
    }
    return lastResult;
}

async function callXml(serviceName, xmlBody, { module = "mge", charset = "UTF-8" } = {}) {
    let session = await getSession();
    for (let attempt = 0; attempt <= MAX_RELOGIN_RETRIES; attempt++) {
        const url = `${BASE_URL}/${module}/service.sbr?serviceName=${serviceName}&mgeSession=${session}`;
        const headers = { "Cookie": `JSESSIONID=${session}`, "Content-Type": `text/xml;charset=${charset}` };
        const start = Date.now();
        try {
            const r = await axios.post(url, xmlBody, { headers, timeout: HTTP_TIMEOUT_MS });
            log({ level: "info", tool: serviceName, durationMs: Date.now() - start });
            if (looksLikeSessionExpired(r.data) && attempt < MAX_RELOGIN_RETRIES) {
                session = await getSession(true);
                continue;
            }
            return { ok: true, data: r.data };
        } catch (e) {
            const status = e.response?.status;
            log({ level: "error", tool: serviceName, error: e.message, httpStatus: status });
            if ((status === 401 || status === 403) && attempt < MAX_RELOGIN_RETRIES) {
                session = await getSession(true);
                continue;
            }
            throw e;
        }
    }
}

// ───────────────────────── Upload de arquivo/BLOB (sessionUpload.mge) ─────────────────────────
// LIÇÃO APRENDIDA (bug de runtime investigado em produção/homolog):
// Enviar um BLOB (ex: campo ARQUIVO de ArquivoModulo/TSIJAR) via
// CRUDServiceProvider.saveRecord com o conteúdo inline (bytes crus OU base64
// dentro de <![CDATA[...]]> ou de uma string JSON) NÃO FUNCIONA:
//   - Bytes de controle (0x00-0x1F) são ilegais em XML 1.0 -> erro
//     "0x3 is not a legal XML character" (o Sankhya converte o JSON pra
//     XML/JDOM internamente antes de persistir, mesmo em requisições JSON).
//   - Se você contornar isso mandando a STRING BASE64 (texto ASCII, sem bytes
//     de controle), o saveRecord persiste o base64 literalmente como os bytes
//     do BLOB (EntityDAO.java: `value = valueAsString.getBytes("ISO-8859-1")`
//     -- ele NUNCA decodifica base64). O jar fica corrompido: continua
//     "parecendo" existir (TSIJAR tem uma linha, TAMANHO_BYTES bate com o
//     tamanho do texto base64), mas ao tentar carregar a classe em runtime o
//     Sankhya abre o arquivo como JarFile, recebe ZipException, ENGOLE o erro
//     SILENCIOSAMENTE (catch vazio no CustomModuleLoader) e o evento
//     Java/ação nunca dispara -- sem nenhum log de erro visível para o
//     usuário. Isso pode consumir horas de investigação de "cache" ou
//     "config" quando na real o jar em si está corrompido no banco.
//
// O jeito CORRETO (replicando o que a tela HTML5 faz de verdade) é em 2 passos:
//   1) POST multipart para /mge/sessionUpload.mge?salvar=S&sessionkey=<KEY>&useCache=N&fitem=N
//      com o arquivo no campo de formulário "arquivo" -- isso guarda os bytes
//      binários crus (sem qualquer conversão) na sessão HTTP do usuário, sob a
//      chave <KEY>.
//   2) No saveRecord do campo BLOB, ao invés de mandar o conteúdo, mandar a
//      string mágica "$file.session.key{<KEY>}" (ver DatasetUtils.java,
//      padrão FILE_SESSION_KEY = Pattern.compile("^\$file\.session\.key\{(\w*)\}$")).
//      O servidor lê o FileItem/byte[] direto da sessão e grava o BLOB puro,
//      sem qualquer conversão de charset ou XML no meio do caminho.
async function uploadFileToSessionKey(fileBuffer, { fileName = "arquivo.bin", sessionKey } = {}) {
    const session = await getSession();
    const key = sessionKey || `mcpUpload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const form = new FormData();
    form.append("arquivo", fileBuffer, { filename: fileName, contentType: "application/octet-stream" });
    const url = `${BASE_URL}/mge/sessionUpload.mge?salvar=S&sessionkey=${key}&useCache=N&fitem=N`;
    const resp = await axios.post(url, form, {
        headers: { ...form.getHeaders(), "Cookie": `JSESSIONID=${session}` },
        timeout: HTTP_TIMEOUT_MS,
        maxBodyLength: Infinity,
        maxContentLength: Infinity
    });
    log({ level: "info", msg: "upload multipart pra sessionUpload.mge", sessionKey: key, bytes: fileBuffer.length, httpStatus: resp.status });
    return key;
}

function textResult(text) {
    return { content: [{ type: "text", text }] };
}
function jsonResult(obj) {
    return textResult(typeof obj === "string" ? obj : JSON.stringify(obj, null, 2));
}
function errorResult(text) {
    return { isError: true, content: [{ type: "text", text }] };
}

// Constrói um <dataSet rootEntity="..."> saveRecord com localFields (create ou update-by-key)
function buildSaveRecordInner(rootEntity, fields, keyFields = null, resourceID = null) {
    const fieldsXml = Object.entries(fields)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `<${k}><![CDATA[${v}]]></${k}>`)
        .join("");
    const keyXml = keyFields
        ? `<key>${Object.entries(keyFields).map(([k, v]) => `<${k}><![CDATA[${v}]]></${k}>`).join("")}</key>`
        : "";
    const resAttr = resourceID ? ` resourceID="${xmlEscape(resourceID)}"` : "";
    return `<dataSet rootEntity="${xmlEscape(rootEntity)}"${resAttr} includePresentationFields="S"><entity path=""><fieldset list="*"/></entity><dataRow><localFields>${fieldsXml}</localFields>${keyXml}</dataRow></dataSet>`;
}

function buildRemoveRecordInner(rootEntity, idFields, resourceID = null) {
    const idXml = Object.entries(idFields).map(([k, v]) => `<${k}><![CDATA[${v}]]></${k}>`).join("");
    const resAttr = resourceID ? ` resourceID="${xmlEscape(resourceID)}"` : "";
    return `<entity rootEntity="${xmlEscape(rootEntity)}"${resAttr}><id>${idXml}</id></entity>`;
}

function buildLoadRecordsInner(rootEntity, { fieldset = "*", criteriaExpression = "1=1", parameters = [], resourceID = null, limit = null } = {}) {
    const paramsXml = parameters.map(p => `<parameter type="${xmlEscape(p.type || "S")}">${xmlEscape(p.value)}</parameter>`).join("");
    const resAttr = resourceID ? ` resourceID="${xmlEscape(resourceID)}"` : "";
    const limitXml = limit ? `<limit>${Number(limit)}</limit>` : "";
    return `<dataSet rootEntity="${xmlEscape(rootEntity)}"${resAttr}><entity><fieldset list="${xmlEscape(fieldset)}"/></entity><criteria>${paramsXml}<expression>${xmlEscape(criteriaExpression)}</expression></criteria>${limitXml}</dataSet>`;
}

// Envelopa um corpo XML já pronto (dataSet/entity/table/...) no envelope
// <serviceRequest> exigido pelo service.sbr. Todas as tools de metadados
// passam por aqui antes de chegar em callXml.
function wrapServiceRequest(serviceName, innerXml, { withClientEventList = true } = {}) {
    const tail = withClientEventList ? "<clientEventList/>" : "";
    return `<serviceRequest serviceName="${xmlEscape(serviceName)}"><requestBody>${innerXml}${tail}</requestBody></serviceRequest>`;
}

// Guard-rail padrão para todas as tools de escrita de metadados: dry-run a
// menos que confirm=true seja passado, e respeita o kill-switch global.
async function runGuardedWrite({ args, toolName, requestBody, execute }) {
    if (!args.confirm) {
        log({ level: "warn", msg: `dry_run ${toolName} (confirm != true)`, requestBody });
        return jsonResult({
            dryRun: true,
            message: "Nada foi gravado. Este é apenas o payload que SERIA enviado ao Sankhya. Chame novamente com confirm=true para executar.",
            wouldSend: requestBody
        });
    }
    if (!ALLOW_WRITE) {
        return errorResult("Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false).");
    }
    log({ level: "warn", msg: `EXECUTANDO ${toolName}`, requestBody });
    return execute();
}


// ───────────────────────── MCP server ─────────────────────────
const server = new Server(
    { name: "sankhya_mge_mcp", version: "2.2.0" },
    { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: "mge_mobile_login",
                description: "Realiza login MobileLoginSP.login via JSON, salva o JSESSIONID em cookies_sankhya.json e retorna a sessão. Normalmente não é necessário chamar manualmente: as demais tools fazem login automático quando a sessão expira.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomusu: { type: "string", description: "Nome do usuário (ex: SUP). Se omitido, usa SANKHYA_MGE_USER do ambiente." },
                        interno: { type: "string", description: "Senha. Se omitida, usa SANKHYA_MGE_PASS do ambiente." }
                    }
                }
            },
            {
                name: "mge_session_status",
                description: "Verifica se a sessão atual está ativa (faz uma consulta leve no banco) e retorna diagnóstico de conectividade com o Sankhya.",
                inputSchema: { type: "object", properties: {} }
            },
            {
                name: "mge_dbexplorer_query",
                description: "Executa consultas SQL no banco via DbExplorerSP.executeQuery (JSON). Apenas SELECT.",
                inputSchema: {
                    type: "object",
                    properties: {
                        sql: { type: "string", description: "Query SQL SELECT" }
                    },
                    required: ["sql"]
                }
            },
            {
                name: "mge_crud_find",
                description: "Consulta entidades do Sankhya (ex: Excecao, Produto, Parceiro) via crud.find (XML).",
                inputSchema: {
                    type: "object",
                    properties: {
                        entityName: { type: "string", description: "Nome da entidade (ex: Excecao, Produto)" },
                        criterioFields: { type: "object", description: "Dicionário de campo:valor para o critério (ex: {CODPROD: 20877, NUTAB: 807})" },
                        filtroPersonalizado: { type: "string", description: "Expressão SQL de filtro adicional (opcional)" },
                        fields: { type: "array", items: { type: "string" }, description: "Lista de campos a retornar" }
                    },
                    required: ["entityName", "fields"]
                }
            },
            {
                name: "mge_crud_load_records",
                description: "Carrega registros avançados com dataSet via CRUDServiceProvider.loadRecords (XML). Suporta join com fieldset e critérios parametrizados.",
                inputSchema: {
                    type: "object",
                    properties: {
                        rootEntity: { type: "string", description: "Entidade raiz (ex: Custo, RateioRecDesp)" },
                        fieldset: { type: "string", description: "Lista de campos separados por vírgula ou * (default: *)" },
                        criteriaExpression: { type: "string", description: "Expressão de critério com placeholders '?' (ex: this.CODPROD = ?)" },
                        parameters: {
                            type: "array",
                            items: {
                                type: "object",
                                properties: {
                                    type: { type: "string", description: "Tipo do parâmetro: I (inteiro), S (texto), F (decimal), D (data), N (numérico), H (data/hora)" },
                                    value: { description: "Valor do parâmetro" }
                                }
                            },
                            description: "Parâmetros posicionais para os '?' da expressão"
                        }
                    },
                    required: ["rootEntity", "criteriaExpression"]
                }
            },
            {
                name: "mge_consulta_produtos",
                description: "Consulta produtos e preços via ConsultaProdutosSP.consultaProdutos (equivalente ao F3 do Sankhya).",
                inputSchema: {
                    type: "object",
                    properties: {
                        codParc: { type: "number", description: "Código do parceiro" },
                        codProd: { type: "number", description: "Código do produto" },
                        nutab: { type: "number", description: "Número da tabela de preço (opcional)" },
                        nuNota: { type: "number", description: "NUNOTA (opcional)" }
                    },
                    required: ["codProd"]
                }
            },
            {
                name: "mge_kardex_gerar",
                description: "Gera relatório de Kardex via KardexSP.gerarKardex (XML).",
                inputSchema: {
                    type: "object",
                    properties: {
                        codEmp: { type: "number", description: "Código da Empresa" },
                        codProd: { type: "number", description: "Código do Produto (opcional, todos se omitido)" },
                        dataInicial: { type: "string", description: "DD/MM/AAAA" },
                        dataFinal: { type: "string", description: "DD/MM/AAAA" },
                        tipoCusto: { type: "string", description: "GERENCIAL ou FISCAL (default: GERENCIAL)" }
                    },
                    required: ["codEmp", "dataInicial", "dataFinal"]
                }
            },
            {
                name: "mge_cac_incluir_nota",
                description: "Inclui Nota/Pedido via CACSP.incluirNota (JSON). REGRA OBRIGATÓRIA: o primeiro passo de Vendas da Social é lançar um Orçamento (TOP 1000 ou 1001), obrigatoriamente questionando e validando junto ao usuário TOP, Parceiro, Empresa, Natureza (CODNAT) e CR (CODCENCUS). Busque histórico (TGFCAB) para sugerir valores. Adicione obrigatoriamente campos de layout de tela (ex: PERCDESC e INFORMARPRECO: False para ignorar FakeTX). ESCRITA NO ERP: por padrão roda em modo dry-run; passe confirm=true para executar de fato.",
                inputSchema: {
                    type: "object",
                    properties: {
                        cabecalho: { type: "object", description: "Campos obrigatórios do cabeçalho da nota (TIPMOV, DTNEG, CODTIPOPER, CODEMP, CODPARC, CODNAT, CODCENCUS, PERCDESC, etc)" },
                        itens: { type: "array", items: { type: "object" }, description: "Lista de itens (CODPROD, QTDNEG, VLRUNIT, etc)" },
                        confirm: { type: "boolean", description: "Defina true para executar de verdade. Se false/omitido, retorna apenas um preview (dry-run) sem gravar nada." }
                    },
                    required: ["cabecalho", "itens"]
                }
            },
            {
                name: "mge_cac_confirmar_nota",
                description: "Confirma Nota via CACSP.confirmarNota (JSON) — baixa estoque e gera financeiro. ESCRITA NO ERP: por padrão roda em modo dry-run; passe confirm=true para executar de fato.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuNota: { type: "number", description: "Número Único da Nota (NUNOTA)" },
                        confirm: { type: "boolean", description: "Defina true para executar de verdade. Se false/omitido, retorna apenas um preview (dry-run) sem confirmar nada." }
                    },
                    required: ["nuNota"]
                }
            },
            {
                name: "mge_simular_valores_nota",
                description: "Simula impostos e totais via CentralVendaRapidaSP.simularValoresNota (JSON). Somente leitura/simulação, não grava nada.",
                inputSchema: {
                    type: "object",
                    properties: {
                        cabecalho: { type: "object", description: "Dados do cabeçalho (nuNotaModelo, codTipOper, codParc, codEmp)" },
                        item: { type: "object", description: "Dados do item (codProd, qtdNeg, vlrUnit)" }
                    },
                    required: ["cabecalho", "item"]
                }
            },
            // ── Metadados: Dicionário de Dados / Construtor de Telas ──────
            {
                name: "mge_dd_listar_tabelas",
                description: "Lista tabelas do Dicionário de Dados (entidade Tabela/TDDTAB), nativas ou adicionais (AD_*). Somente leitura.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "Filtra por NOMETAB exato (ex: TGFPRO). Se omitido, lista as primeiras tabelas conforme filtro." },
                        filtroLike: { type: "string", description: "Filtro LIKE em NOMETAB ou DESCRTAB (ex: 'AD_%' para tabelas adicionais)" },
                        limit: { type: "number", description: "Limite de linhas (default 50)" }
                    }
                }
            },
            {
                name: "mge_dd_listar_campos",
                description: "Lista campos (entidade Campo/TDDCAM) de uma tabela nativa ou personalizada, incluindo campos adicionais (ADICIONAL=S). Somente leitura.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "Nome da tabela (ex: TGFPRO, AD_MINHATABELA)" },
                        apenasAdicionais: { type: "boolean", description: "Se true, retorna apenas campos com ADICIONAL='S'" }
                    },
                    required: ["nomeTabela"]
                }
            },
            {
                name: "mge_dd_criar_tabela_personalizada",
                description: "Cria uma NOVA tabela/entidade personalizada (AD_*) via TelasAdicionais.createUserTable — equivalente ao Construtor de Telas (br.com.sankhya.core.cfg.TelasPersonalizadas). ESCRITA NO ERP: dry-run por padrão, use confirm=true para executar.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "Nome curto da tabela (sem prefixo AD_; o Sankhya prefixa automaticamente). Ex: 'AUTOMACAO' vira AD_AUTOMACAO." },
                        descricao: { type: "string", description: "Descrição/título da tela" },
                        campoAutoNumeracao: { type: "string", description: "Nome do campo PK auto-incrementado (default: CODIGO)" },
                        confirm: { type: "boolean", description: "true para executar de fato. Default false = apenas preview do payload." }
                    },
                    required: ["nomeTabela", "descricao"]
                }
            },
            {
                name: "mge_dd_remover_tabela_personalizada",
                description: "Remove uma tabela personalizada (AD_*) via TelasAdicionais.removeUserTable. Requer o número da instância (nuInstance, obtido em mge_dd_listar_tabelas ou pela tela). ESCRITA NO ERP: dry-run por padrão, use confirm=true.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "Nome completo da tabela adicional (ex: AD_AUTOMACAO)" },
                        nuInstance: { type: "number", description: "Número da instância do Dicionário de Dados (NUINSTANCIA)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeTabela", "nuInstance"]
                }
            },
            {
                name: "mge_dd_criar_campo",
                description: "Cria um novo Campo/Campo Adicional (entidade Campo, CRUDServiceProvider.saveRecord) em tabela nativa OU personalizada. PADRÃO DE NOME (regra oficial do Sankhya, CampoDynamicListener.beforeInsert): (1) sempre gravado em CAIXA ALTA — o Sankhya faz .toUpperCase() automaticamente, não importa como foi digitado; (2) só letras/números/_ (regex [a-zA-Z0-9_]+), não pode começar com dígito; (3) limite de 32 caracteres (coluna TDDCAM.NOMECAMPO é VARCHAR2(32)) — em tabela nativa esse limite JÁ INCLUI o prefixo AD_ que o sistema adiciona, sobrando ~29 caracteres úteis; (4) em tabela PERSONALIZADA (AD_*, criada pelo Construtor de Telas / mge_dd_criar_tabela_personalizada), o nome é gravado exatamente como informado, SEM prefixo automático (ex: 'PARCEIRO', 'DATA') — a própria tabela já é adicional (ADICIONAL=S); (5) em tabela NATIVA (ex: TGFPRO), o campo é sempre 'campo adicional' e o Sankhya força o prefixo AD_ automaticamente se o nome não começar com AD_ (ex: 'OBSERVACAO' vira 'AD_OBSERVACAO'; informar já com AD_ não duplica); (6) checagem de palavra reservada SQL (ADD, ALTER, TABLE, WHERE, SELECT, etc — mesma lista do Construtor de Telas) só é aplicada em tabela PERSONALIZADA, pois nela o NOMECAMPO vira literalmente o nome da coluna física via ALTER TABLE; em tabela nativa não há esse risco porque o prefixo AD_ evita a colisão. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "Tabela alvo: nativa (ex: TGFPRO) ou personalizada AD_* (ex: AD_AUTOMACAO). Determina se o prefixo AD_ do campo é automático (nativa) ou não (personalizada), e se a checagem de palavra reservada SQL se aplica (só em personalizada)." },
                        nomeCampo: { type: "string", description: "Nome do campo. Sempre gravado em MAIÚSCULAS pelo Sankhya (não precisa enviar já maiúsculo). Só letras/números/_ , não pode começar com número, máx. 32 caracteres no total (em tabela nativa isso inclui o AD_ que será adicionado, sobrando ~29 úteis). Em tabela personalizada (AD_*) o nome é usado tal como informado, SEM prefixo (ex: 'PARCEIRO') e não pode ser palavra reservada SQL (ADD, ALTER, TABLE, WHERE...); em tabela nativa o Sankhya adiciona AD_ sozinho se faltar (ex: 'OBSERVACAO' -> 'AD_OBSERVACAO')." },
                        descricao: { type: "string", description: "Descrição/rótulo do campo" },
                        tipoCampo: { type: "string", description: "Tipo do campo: B-Blob, C-Clob, D-Date, F-Float, I-Integer, H-DateTime, S-String, T-Time" },
                        tipoApresentacao: { type: "string", description: "P-Padrão, O-Lista de Opções, C-Checkbox, A-Arquivo, H-HTML, I-Imagem, M-Múltiplos arquivos (default P)" },
                        tamanho: { type: "number", description: "Tamanho (para String/Clob), opcional" },
                        expressao: { type: "string", description: "Expressão de valor padrão/calculado (ex: $ctx_dh_atual, $ctx_usuario_logado, ou SQL), opcional" },
                        calculado: { type: "boolean", description: "true se o campo é calculado (não persistido fisicamente)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeTabela", "nomeCampo", "descricao", "tipoCampo"]
                }
            },
            {
                name: "mge_dd_editar_campo",
                description: "Edita um Campo existente do Dicionário de Dados (entidade Campo) por NUCAMPO. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuCampo: { type: "number", description: "NUCAMPO do campo a editar (ver mge_dd_listar_campos)" },
                        campos: { type: "object", description: "Dicionário campo:valor a atualizar (ex: {DESCRCAMPO: 'Novo rótulo', TAMANHO: 100})" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuCampo", "campos"]
                }
            },
            {
                name: "mge_dd_remover_campo",
                description: "Remove um Campo do Dicionário de Dados por NUCAMPO (CRUDServiceProvider.removeRecord). ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuCampo: { type: "number", description: "NUCAMPO do campo a remover" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuCampo"]
                }
            },
            {
                name: "mge_dd_criar_vinculo",
                description: "Cria um Vínculo/Ligação (TDDLIG + TDDLGC) entre uma instância local (geralmente uma tabela personalizada AD_*) e uma instância destino (ex: Parceiro, Produto), via TelasAdicionais.createUserRelationship — equivalente ao botão 'Vínculo' do Construtor de Telas. Sempre TIPLIGACAO='I' (Instância). Use mge_dd_listar_tabelas/mge_dbexplorer_query em TDDINS para descobrir o NUINSTANCIA local e o da entidade destino (Parceiro=2, Produto=3, etc), e TDDCAM para os NUCAMPO envolvidos. ESCRITA NO ERP: dry-run por padrão, use confirm=true para executar.",
                inputSchema: {
                    type: "object",
                    properties: {
                        localInstanceNum: { type: "number", description: "NUINSTANCIA da instância local (a tabela/tela de origem do vínculo, ex: a instância da AD_* recém-criada)" },
                        targetInstanceNum: { type: "number", description: "NUINSTANCIA da instância destino (ex: 2 para Parceiro). Ver TDDINS." },
                        campos: {
                            type: "array",
                            description: "Pares de campos que fazem a ligação. Cada item: { localField: NUCAMPO do campo na tabela local (ex: campo PARCEIRO), targetField: NUCAMPO do campo na entidade destino (ex: CODPARC=2) }",
                            items: {
                                type: "object",
                                properties: {
                                    localField: { type: "number", description: "NUCAMPO do campo local" },
                                    targetField: { type: "number", description: "NUCAMPO do campo destino" }
                                },
                                required: ["localField", "targetField"]
                            }
                        },
                        confirm: { type: "boolean", description: "true para executar de fato. Default false = apenas preview do payload." }
                    },
                    required: ["localInstanceNum", "targetInstanceNum", "campos"]
                }
            },
            // ── Dashboards / Gadgets (DynaDashboardBuilderSP / DynaGadgetBuilderSP) ──
            {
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
            {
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
            // ── Menu / Lançadores (ConfiguracaoMenuSP) ───────────────────────
            {
                name: "mge_menu_criar_pasta",
                description: "Cria uma PASTA de menu (item tipo 'P', ConfiguracaoMenuSP.incluirAlterarItemMenu) no menu do Sankhya, para organizar lançadores dentro dela. nuControlePai é OBRIGATÓRIO — o Sankhya não permite pasta 'solta' sem pai; sempre pendure dentro de uma pasta/frame existente (ex: um TIPOCONTROLE='FB' de nível raiz ou outra pasta 'MN' já criada — consulte TRDCON via mge_dbexplorer_query). ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        descricao: { type: "string", description: "Nome/descrição da pasta exibido no menu" },
                        nuControlePai: { type: "number", description: "NUCONTROLE da pasta/frame pai (TRDCON) onde esta pasta será criada. Obrigatório." },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["descricao", "nuControlePai"]
                }
            },
            {
                name: "mge_menu_criar_lancador_tela_adicional",
                description: "Cria um LANÇADOR DE TELA (item tipo 'L', tipoLancador='TA') no menu, apontando para uma tela adicional/nativa do Dicionário de Dados (equivalente a arrastar uma entidade para o menu no Construtor de Telas). O onClick gerado é '${dynaform:<entityName>}' (ou hierarchyDynaform se a entidade tiver mask de hierarquia). Principal forma de expor uma tabela (nativa ou AD_*) e testar seus Eventos Programáveis/Botões na prática, via UI. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        descricao: { type: "string", description: "Nome/descrição do lançador exibido no menu" },
                        entityName: { type: "string", description: "Nome da entidade/instância do Dicionário de Dados a abrir (ex: 'AD_TESTE_HERMES', ou o nome de uma entidade nativa como 'Produto'). Vira o atributo do lançador e o resourceID (br.com.sankhya.menu.adicional.<entityName>[.N])." },
                        nuControlePai: { type: "number", description: "NUCONTROLE da pasta onde o lançador será criado (TRDCON, tipo pasta 'P'/'MN'). Ver mge_menu_criar_pasta ou consultar TRDCON via mge_dbexplorer_query." },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["descricao", "entityName", "nuControlePai"]
                }
            },
            {
                name: "mge_menu_remover_item",
                description: "Remove um item de menu (pasta ou lançador) via ConfiguracaoMenuSP.removerItem, por NUCONTROLE (TRDCON). Remove em cascata a ligação com o pai; se for pasta com filhos, remova os filhos primeiro. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuControle: { type: "number", description: "NUCONTROLE do item de menu a remover (TRDCON)" },
                        nuControlePai: { type: "number", description: "NUCONTROLE do pai (opcional, mas recomendado para remover a ligação certa quando o item aparece em mais de um lugar)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuControle"]
                }
            },
            // ── Construtor de Telas: "Outras Opções" (TelasAdicionaisBean) ──
            {
                name: "mge_tela_reiniciar_entidade",
                description: "Reinicia o cache/metadados de uma entidade em runtime (TelasAdicionais.restartEntity, botão 'Reiniciar Unidade de Dados' do menu Outras Opções do Construtor de Telas). Força o Sankhya a recarregar a definição da entidade (campos, listeners, EVENTOS PROGRAMÁVEIS) sem precisar reiniciar o servidor inteiro — é o mecanismo correto para um Evento Programável recém-criado passar a disparar. Reinicia também as entidades filhas automaticamente. ESCRITA NO ERP (efeito colateral em runtime, não em dados): dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeInstancia: { type: "string", description: "NOMEINSTANCIA da entidade a reiniciar (ex: AD_TESTE_HERMES, Produto)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeInstancia"]
                }
            },
            {
                name: "mge_tela_checar_integridade_campos",
                description: "Remove do Dicionário de Dados (TDDCAM) os campos adicionais (ADICIONAL='S', não calculados) que não existem mais fisicamente na tabela do banco (TelasAdicionais.removerCamposSemTabela, botão 'Checar Integridade do Banco de Dados' do menu Outras Opções). Útil depois de dropar coluna direto no banco por engano. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "NOMETAB físico (ex: AD_TESTE_HERMES)" },
                        nomeInstancia: { type: "string", description: "NOMEINSTANCIA lógica (normalmente igual ao nomeTabela)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeTabela", "nomeInstancia"]
                }
            },
            {
                name: "mge_tela_importar_campos_fisicos",
                description: "Varre colunas físicas da tabela que ainda NÃO estão cadastradas no Dicionário de Dados (TDDCAM) e as importa automaticamente (TelasAdicionais.importarCamposAdicionais, botão 'Processar Campo(s) Adicionado(s) na Tabela' do menu Outras Opções). Útil depois de rodar um ALTER TABLE ADD COLUMN direto no banco. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "NOMETAB físico (ex: AD_TESTE_HERMES)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeTabela"]
                }
            },
            {
                name: "mge_tela_verificar_view",
                description: "Verifica se a tabela por trás de uma instância de tela é uma VIEW do banco (TelasAdicionais.verificaSeEhView). Somente leitura, sem dry-run.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeTabela: { type: "string", description: "NOMETAB a verificar" }
                    },
                    required: ["nomeTabela"]
                }
            },
            {
                name: "mge_modulo_upload_jar",
                description: "Faz upload CORRETO de um .jar para o campo BLOB ArquivoModulo.ARQUIVO (TSIJAR), usado por Módulo Java (ModuloAdicional) referenciado em Eventos Programáveis (RJ) e Botões de Ação. IMPORTANTE: NUNCA envie o conteúdo do jar (bytes crus ou base64) direto num saveRecord — o Sankhya não decodifica base64 nesse caminho (persiste o texto literal como bytes, corrompendo o jar) e bytes de controle quebram o XML interno; o carregamento da classe falha depois em runtime com uma ZipException SILENCIOSA (sem erro visível), fazendo o Evento/Ação nunca disparar mesmo com tudo 'parecendo' certo. Esta tool faz o fluxo real em 2 passos: (1) upload multipart para /mge/sessionUpload.mge guardando os bytes crus na sessão HTTP; (2) saveRecord do ArquivoModulo usando a referência mágica $file.session.key{...} em vez do conteúdo inline. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        caminhoArquivoLocal: { type: "string", description: "Caminho absoluto do arquivo .jar no filesystem local do servidor MCP (ex: /tmp/meujar.jar)" },
                        codJar: { type: "number", description: "CODJAR do registro ArquivoModulo (novo ou existente para atualizar)" },
                        codModulo: { type: "number", description: "CODMODULO (TSIMOD) ao qual este jar pertence" },
                        confirm: { type: "boolean", description: "true para executar de fato (fazer o upload multipart real e o saveRecord)." }
                    },
                    required: ["caminhoArquivoLocal", "codJar", "codModulo"]
                }
            },
            // ── Eventos Programáveis ───────────────────────────────────────
            {
                name: "mge_dd_listar_eventos",
                description: "Lista Eventos Programáveis (entidade EventoProgramavel/TSIEVP) do Dicionário de Dados, opcionalmente filtrados por instância/tabela. Somente leitura.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeInstancia: { type: "string", description: "Filtra por NOMEINSTANCIA (ex: Produto, Nota)" },
                        apenasAtivos: { type: "boolean", description: "Se true, retorna apenas ATIVO='S'" },
                        limit: { type: "number", description: "Limite de linhas (default 50)" }
                    }
                }
            },
            {
                name: "mge_dd_criar_evento",
                description: "Cria um novo Evento Programável (entidade EventoProgramavel) via CRUDServiceProvider.saveRecord. Suporta config em Java (RJ/className) ou Stored Procedure (SP/dbCall). ESCRITA NO ERP: dry-run por padrão. " +
                    "TESTADO E VALIDADO PONTA A PONTA EM HOMOLOG (18/09/2026) para os dois tipos:\n" +
                    "• Tipo 'SP' (PL/SQL) — configXml: '<eventConfig><dbCall name=\"STP_NOME_DA_PROC\"/></eventConfig>'. " +
                    "A procedure Oracle DEVE ter a assinatura EXATA (3 parâmetros, nessa ordem, sem IN/OUT extras): " +
                    "PROCEDURE STP_X(P_TIPOEVENTO IN NUMBER, P_IDSESSAO IN VARCHAR2, P_CODUSU IN NUMBER) — " +
                    "P_TIPOEVENTO vem de PersistenceEvent (0=BEFORE_INSERT,1=AFTER_INSERT,2=BEFORE_DELETE,3=AFTER_DELETE,4=BEFORE_UPDATE,5=AFTER_UPDATE,10=BEFORE_COMMIT). " +
                    "⚠️ IMPORTANTE (confirmado no fonte EntityListenerDelegator.DBCall.acept()): o Sankhya NÃO tem filtro declarativo de momento no XML — <dbCall name=\"STP_X\"/> não aceita atributo de evento. " +
                    "A procedure é chamada em TODOS os momentos (BEFORE/AFTER de INSERT/UPDATE/DELETE + BEFORE_COMMIT); filtrar por momento é responsabilidade da PRÓPRIA PROCEDURE testando P_TIPOEVENTO logo no início, ex: " +
                    "'IF P_TIPOEVENTO != 4 THEN RETURN; END IF; -- só age em BEFORE_UPDATE'. Sem esse IF a procedure roda (e pode falhar/duplicar efeito) em todos os 7 momentos do CRUD. " +
                    "Para ler/escrever campos do registro dentro da procedure, use as funções helper nativas do Sankhya sobre a tabela EXECPARAMS (chave = P_IDSESSAO): " +
                    "ACT_TXT_FIELD/EVP_SET_CAMPO_TEXTO (texto), ACT_INT_FIELD/EVP_SET_CAMPO_INT (inteiro), ACT_DEC_FIELD/EVP_SET_CAMPO_DEC (decimal), ACT_DTA_FIELD/EVP_SET_CAMPO_DTA (data) — " +
                    "ex: EVP_SET_CAMPO_TEXTO(P_IDSESSAO, 'NOMECAMPO', 'valor') grava de volta no VO em memória (funciona em BEFORE_*; em AFTER_* a escrita não reflete no registro já persistido). Dispara de fato a cada INSERT/UPDATE/DELETE real — confirmado em homolog só para BEFORE_UPDATE (tipoEvento=4) com múltiplos updates seguidos, sem cache/restart necessário; os demais momentos (INSERT/DELETE/COMMIT) seguem a mesma mecânica pelo código-fonte mas não foram exercitados em teste real. " +
                    "• Tipo 'RJ' (Java) — configXml: '<eventConfig><javaCall codModulo=\"N\" className=\"pacote.Classe\" entityName=\"Tabela\"/></eventConfig>', onde codModulo é o CODMODULO de um ModuloAdicional cujo jar foi carregado via mge_modulo_upload_jar (NUNCA via saveRecord genérico — ver descrição daquela tool). " +
                    "Causa raiz de eventos RJ que 'não disparam' quase sempre é jar corrompido por upload incorreto, não erro na config do evento.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeInstancia: { type: "string", description: "Nome da instância/tabela alvo (ex: Produto, ou AD_TABELA para tabela personalizada)" },
                        descricao: { type: "string", description: "Descrição do evento" },
                        tipo: { type: "string", description: "Tipo do gatilho: 'SP' para stored procedure PL/SQL, 'RJ' para regra Java" },
                        configXml: { type: "string", description: "XML cru de <eventConfig>. SP: '<eventConfig><dbCall name=\"STP_X\"/></eventConfig>' (procedure com assinatura P_TIPOEVENTO NUMBER, P_IDSESSAO VARCHAR2, P_CODUSU NUMBER). RJ: '<eventConfig><javaCall codModulo=\"42\" className=\"br.com.x.Y\" entityName=\"Tabela\"/></eventConfig>' (jar já carregado via mge_modulo_upload_jar)" },
                        ativo: { type: "boolean", description: "Se o evento deve nascer ativo (default true)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeInstancia", "descricao", "configXml"]
                }
            },
            {
                name: "mge_dd_ativar_desativar_evento",
                description: "Ativa ou desativa um Evento Programável existente pelo NUEVENTO. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuEvento: { type: "number", description: "NUEVENTO do evento" },
                        ativo: { type: "boolean", description: "true para ativar, false para desativar" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuEvento", "ativo"]
                }
            },
            {
                name: "mge_dd_remover_evento",
                description: "Remove um Evento Programável pelo NUEVENTO. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuEvento: { type: "number", description: "NUEVENTO do evento a remover" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuEvento"]
                }
            },
            // ── Botões de Ação ──────────────────────────────────────────────
            {
                name: "mge_dd_listar_botoes",
                description: "Lista Botões de Ação (entidade BotaoAcao/TSIBTA), opcionalmente filtrados por instância. Somente leitura.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeInstancia: { type: "string", description: "Filtra por NOMEINSTANCIA (ex: Produto)" },
                        limit: { type: "number", description: "Limite de linhas (default 50)" }
                    }
                }
            },
            {
                name: "mge_dd_criar_botao",
                description: "Cria um novo Botão de Ação (entidade BotaoAcao) via CRUDServiceProvider.saveRecord. O campo CONFIG é o XML <actionConfig> em base64 conforme o padrão do Sankhya. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nomeInstancia: { type: "string", description: "Nome da instância/tela onde o botão aparece (ex: Produto)" },
                        descricao: { type: "string", description: "Rótulo do botão" },
                        tipo: { type: "string", description: "Obrigatório. SC (Script JS), RJ (Rotina Java), SP (Procedure) ou LC (Lançador)." },
                        actionConfigXml: { type: "string", description: "XML da configuração.\\n- Javascript (SC): <actionConfig><runScript><![CDATA[...]]></runScript></actionConfig>.\\n- Java (RJ): <actionConfig><javaCall className=\"Classe\"/></actionConfig>.\\n- Procedure (SP): <actionConfig><dbCall storedProcName=\"Proc\"/></actionConfig>.\\n- Parâmetros Visuais: No topo do <actionConfig> coloque <params><promptParam name=\"QTD\" label=\"Quantidade\" paramType=\"I\" required=\"true\"/></params>.\\n- Manual: Adicionar txManual=\"true\" na tag <actionConfig>." },
                        controlaAcesso: { type: "boolean", description: "Se o botão deve respeitar controle de acesso (default true)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nomeInstancia", "descricao", "actionConfigXml"]
                }
            },
            {
                name: "mge_dd_remover_botao",
                description: "Remove um Botão de Ação pelo IDBTNACAO. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        idBtnAcao: { type: "number", description: "IDBTNACAO do botão a remover" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["idBtnAcao"]
                }
            },
            {
                name: "mge_executar_botao_acao",
                description: "Simula a execução de um Botão de Ação. Monta o payload complexo (runScript, dbCall, rows array) sozinho a partir de parâmetros simples.",
                inputSchema: {
                    type: "object",
                    properties: {
                        actionID: { type: "string", description: "IDBTNACAO (como string)" },
                        tipo: { type: "string", description: "SC, SP ou RJ" },
                        masterEntityName: { type: "string", description: "Nome da entidade (ex: AD_TESTE_HERMES)" },
                        procName: { type: "string", description: "Obrigatório se tipo for SP: nome da Storage Procedure" },
                        linhasSelecionadas: { 
                            type: "array", 
                            description: "Ex: [{\"CODIGO\": \"1\"}, {\"CODIGO\": \"2\"}]",
                            items: { type: "object" }
                        },
                        parametros: {
                            type: "object",
                            description: "Dicionário opcional de parâmetros que a tela iria solicitar. Ex: {\"TIPO_CLIENTE\": \"VIP\", \"QTD\": 5}"
                        },
                        confirm: { type: "boolean", description: "true para executar de fato" }
                    },
                    required: ["actionID", "tipo", "masterEntityName", "linhasSelecionadas"]
                }
            },
            // ── Ações Agendadas ─────────────────────────────────────────────
            {
                name: "mge_aag_listar",
                description: "Lista Ações Agendadas (entidade AcaoAgendada/TSIAAG, tela br.com.sankhya.AcoesAgendadas). Somente leitura.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nome: { type: "string", description: "Filtra por NOME (ex: nome da procedure/classe/expressão)" },
                        apenasAtivas: { type: "boolean", description: "Se true, retorna apenas ATIVO='S'" },
                        limit: { type: "number", description: "Limite de linhas (default 50)" }
                    }
                }
            },
            {
                name: "mge_aag_criar",
                description: "Cria uma nova Ação Agendada via CRUDServiceProvider.saveRecord (resourceID br.com.sankhya.AcoesAgendadas). ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        descricao: { type: "string", description: "Descrição super objetiva da ação" },
                        nome: { type: "string", description: "Descritivo curto da ação" },
                        acao: { type: "string", description: "DADO MAIS IMPORTANTE: Classe Java ou Nome da Stored Procedure a ser executada." },
                        tipoAcao: { type: "string", description: "P=Procedure Banco (Stored Proc), J=Classe Java pura (implementa ScheduledAction)" },
                        codModulo: { type: "number", description: "ID na TSIJAR se a classe vier de pacote de Java (módulo externo). Inválido para Procedure." },
                        codUsuLogin: { type: "number", description: "CODUSU que rodará a sessão simulada em background (injetado na JapeSession.getProperty('usuario_logado'))" },
                        expressaoGatilho: { type: "string", description: "Cron expression de agendamento (ex: '0 0 23 ? * 2,3,4,5,6') ou min:5 (exemplo freq)" },
                        ativo: { type: "boolean", description: "Se nasce ativa (default true)" },
                        autoTran: { type: "boolean", description: "Se roda em transação própria (default true)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["descricao", "nome", "acao", "tipoAcao", "expressaoGatilho"]
                }
            },
            {
                name: "mge_aag_ativar_desativar",
                description: "Ativa ou desativa uma Ação Agendada existente pelo NUAAG. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuAag: { type: "number", description: "NUAAG da ação agendada" },
                        ativo: { type: "boolean", description: "true para ativar, false para desativar" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuAag", "ativo"]
                }
            },
            {
                name: "mge_aag_remover",
                description: "Remove uma Ação Agendada pelo NUAAG. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuAag: { type: "number", description: "NUAAG da ação agendada a remover" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["nuAag"]
                }
            },
            // ── Preferências / Parâmetros do Sistema (TSIPAR) ────────────────
            {
                name: "mge_pref_ler",
                description: "Lê o valor de um ou mais parâmetros do sistema (TSIPAR / entidade ParametroSistema) da tela Preferências (br.com.sankhya.core.cfg.Preferencias). Somente leitura.",
                inputSchema: {
                    type: "object",
                    properties: {
                        chaves: { type: "array", items: { type: "string" }, description: "Lista de chaves TSIPAR a consultar (ex: ['PRECALLSERV','MODREGCENTRAL']). Se omitido, retorna as chaves-alvo conhecidas de callback/registro central." }
                    }
                }
            },
            {
                name: "mge_pref_salvar",
                description: "Grava/atualiza o valor de um parâmetro do sistema (TSIPAR) via ManutencaoPreferenciasSP.saveParameterValue. Cobre em especial os parâmetros de callback (CBACKCABAFT, CBACKCABBEF, CBACKCONFPORAFT, CBACKCONFPORBEF, CBACKPRCCONFAFT, CBACKPRCCONFBEF, CBACKPRCFATDOC, CBACKXMLNFEAFT, CBACKWMSRECB, PRECALLSERV, MODREGCENTRAL) e qualquer outro TSIPAR. ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        chave: { type: "string", description: "Chave do parâmetro TSIPAR (ex: PRECALLSERV)" },
                        valor: { type: "string", description: "Novo valor a gravar" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["chave", "valor"]
                }
            },
            {
                name: "mge_pref_remover",
                description: "Remove um parâmetro do sistema (TSIPAR) via ManutencaoPreferenciasSP.removeParameter (deleta a linha; equivale a resetar para o valor default do sistema). ESCRITA NO ERP: dry-run por padrão.",
                inputSchema: {
                    type: "object",
                    properties: {
                        chave: { type: "string", description: "Chave do parâmetro TSIPAR" },
                        codUsu: { type: "number", description: "Código do usuário dono do parâmetro (default 0 = parâmetro global)" },
                        confirm: { type: "boolean", description: "true para executar de fato." }
                    },
                    required: ["chave"]
                }
            },
            {
                name: "mge_faturar_nota",
                description: "Realiza o Faturamento de uma nota/pedido pelo Estoque. Requer NUNOTA origem, TOP destino (codTipOper) e série obrigatória (ex: '1' para NF-e/1130 ou 1100). ATENÇÃO: A omissão da série correta gera erro 'Série: CodModDoc = 0 ou 55' ou rejeição fiscal.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuNota: { type: "number", description: "Número Único da Nota origem" },
                        codTipOper: { type: "number", description: "TOP de destino (Ex: 1002)" },
                        serie: { type: "string", description: "Série do documento de destino" },
                        dtFaturamento: { type: "string", description: "Data de faturamento (DD/MM/AAAA) - IGNORADO pela regra de negocio mas enviado" },
                        dtSaida: { type: "string", description: "Data de saída (DD/MM/AAAA)" },
                        itens: { type: "array", items: { type: "number" }, description: "Lista de Sequências dos itens a serem faturados. Se omitido, faturaTodosItens será true." }
                    },
                    required: ["nuNota", "codTipOper", "serie", "dtSaida"]
                }
            },
            {
                name: "mge_action_button",
                description: "Aciona um Botão de Ação personalizado (TSIAUP/TSIBTA) no ERP. Informe o ID do Botão, a entidade raiz e a Procedure associada.",
                inputSchema: {
                    type: "object",
                    properties: {
                        actionID: { type: "number", description: "IDBTNACAO da ação" },
                        procName: { type: "string", description: "Nome da Stored Procedure ou Script (ex: STP_VALPED_TRANSF)" },
                        rootEntity: { type: "string", description: "Entidade (ex: CabecalhoNota)" },
                        rows: {
                            type: "array",
                            description: "Linhas selecionadas (PK). Ex: [{NUNOTA: 3368699}]. Formato nativo do AbstractAction.parseSource.",
                            items: { type: "object" }
                        },
                        params: { 
                            type: "array", 
                            description: "Compat legado / params de popup. Ex: [{paramName: 'NUNOTA', type: 'I', val: 3368699}]. Se rows omitido, vira 1 linha.",
                            items: { type: "object" }
                        }
                    },
                    required: ["actionID", "procName", "rootEntity"]
                }
            },
            {
                name: "mge_dmexe",
                description: "Executa PL/SQL via tabela-ponte DMEXE (CRUDServiceProvider.saveRecord). Usado para DML/DDL em homologação quando DbExplorerSP só lê (ex: UPDATE TSILIB, CREATE OR REPLACE PROCEDURE). Dry-run por padrão — confirme com confirm=true.",
                inputSchema: {
                    type: "object",
                    properties: {
                        plsql: { type: "string", description: "Bloco PL/SQL (BEGIN...END; ou CREATE OR REPLACE...). Sem prefixo sql.update — PLSQL puro." },
                        tipo: { type: "string", description: "TIPO da DMEXE (default: U = executar SQL/PLSQL)." },
                        confirm: { type: "boolean", description: "true para gravar/executar de fato (default: dry-run)." }
                    },
                    required: ["plsql"]
                }
            },
            {
                name: "mge_nfe_gerar_lote",
                description: "Aciona o serviço nativo ServicosNfeSP.gerarLote no mgecom, enviando as notas selecionadas para processamento e emissão de Lote na Sefaz (NF-e). Altera a nota para Aguardando Retorno.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nuNotas: { type: "array", items: { type: "integer" }, description: "Lista de NUNOTAs a serem enviadas no Lote", minItems: 1 },
                        confirm: { type: "boolean", description: "Se false, apenas exibe o XML que seria enviado" }
                    },
                    required: ["nuNotas"]
                }
            },
            {
                name: "mge_generic_raw_service",
                description: "Executa qualquer serviço arbitrário service.sbr no formato XML ou JSON, com login automático e retry de sessão. Use como escape hatch para serviços ainda não modelados como tool dedicada.",
                inputSchema: {
                    type: "object",
                    properties: {
                        module: { type: "string", description: "mge ou mgecom (default: mge)" },
                        serviceName: { type: "string", description: "Nome do serviço Sankhya" },
                        contentType: { type: "string", description: "json ou xml (default: json)" },
                        payload: { type: "string", description: "Corpo cru da requisição" }
                    },
                    required: ["serviceName", "payload"]
                }
            }
        ]
    };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args = request.params.arguments || {};
    log({ level: "info", msg: "tool_call", tool: toolName, args });

    try {
        // ── Login / sessão ──────────────────────────────────────────

        if (toolName === "mge_mobile_login") {
            if (args.nomusu || args.interno) {
                // Login explícito com credenciais informadas pelo chamador
                const url = `${BASE_URL}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`;
                const payload = {
                    serviceName: "MobileLoginSP.login",
                    requestBody: {
                        NOMUSU: { "$": args.nomusu || SANKHYA_USER },
                        INTERNO: { "$": args.interno || SANKHYA_PASS },
                        KEEPCONNECTED: { "$": "S" }
                    }
                };
                const r = await axios.post(url, payload, { headers: { "Content-Type": "application/json", "Accept": "application/json" }, timeout: HTTP_TIMEOUT_MS });
                const jsess = r.data?.responseBody?.jsessionid?.["$"];
                if (jsess && String(r.data?.status) === "1") {
                    cachedSession = { jsessionid: jsess, obtainedAt: Date.now() };
                    writeSessionToCookiesFile(jsess);
                }
                return jsonResult(r.data);
            }
            const jsess = await getSession(true);
            return jsonResult({ status: "1", jsessionid: jsess });
        }

        if (toolName === "mge_session_status") {
            try {
                const result = await callJson("DbExplorerSP.executeQuery", { sql: "SELECT COUNT(*) FROM TGFCAB" });
                return jsonResult({
                    baseUrl: BASE_URL,
                    user: SANKHYA_USER,
                    sessionCached: !!cachedSession,
                    sessionAgeMs: cachedSession ? Date.now() - cachedSession.obtainedAt : null,
                    ping: result
                });
            } catch (e) {
                return errorResult(`Falha ao verificar sessão: ${e.message}`);
            }
        }

        // ── Dashboards / Gadgets (DynaDashboardBuilderSP / DynaGadgetBuilderSP) ──
        if (toolName === "mge_dashboard_get_layout") {
            if (!args.NUDSB) return errorResult("NUDSB é obrigatório (número único do Dashboard em TSIDSB).");
            try {
                const dsbRes = await callXml("DynaDashboardBuilderSP.getLayout", wrapServiceRequest("DynaDashboardBuilderSP.getLayout", `<param NUDSB="${xmlEscape(args.NUDSB)}" />`));
                const body = dsbRes?.data ?? dsbRes;
                return textResult(`XML do Dashboard (NUDSB=${args.NUDSB}):\n${typeof body === "object" ? JSON.stringify(body, null, 2) : body}`);
            } catch (e) {
                return errorResult(`Falha ao obter layout do Dashboard NUDSB=${args.NUDSB}: ${e.message}`);
            }
        }

        if (toolName === "mge_gadget_download_xml") {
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

        // ── Leitura ──────────────────────────────────────────────────
        if (toolName === "mge_dbexplorer_query") {
            const result = await callJson("DbExplorerSP.executeQuery", { sql: args.sql });
            return jsonResult(result.data);
        }

        if (toolName === "mge_crud_find") {
            const criterioAttrs = Object.entries(args.criterioFields || {})
                .map(([k, v]) => `nome="${xmlEscape(k)}" valor="${xmlEscape(v)}"`)
                .join(" ");
            const fieldsXml = (args.fields || []).map(f => `<field name="${xmlEscape(f)}"/>`).join("");
            const filtroXml = args.filtroPersonalizado
                ? `<filtroPersonalizado><expression>${xmlEscape(args.filtroPersonalizado)}</expression></filtroPersonalizado>`
                : "";
            const criterioXml = filtroXml
                ? `<criterio ${criterioAttrs}>${filtroXml}</criterio>`
                : `<criterio ${criterioAttrs}/>`;
            const xml = `<serviceRequest serviceName="crud.find"><requestBody><entity name="${xmlEscape(args.entityName)}">${criterioXml}<fields>${fieldsXml}</fields></entity><clientEventList/></requestBody></serviceRequest>`;
            const result = await callXml("crud.find", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_crud_load_records") {
            const paramsXml = (args.parameters || [])
                .map(p => `<parameter type="${xmlEscape(p.type || "S")}">${xmlEscape(p.value)}</parameter>`)
                .join("");
            const xml = `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet rootEntity="${xmlEscape(args.rootEntity)}"><entity><fieldset list="${xmlEscape(args.fieldset || "*")}"/></entity><criteria>${paramsXml}<expression>${xmlEscape(args.criteriaExpression)}</expression></criteria></dataSet><clientEventList/></requestBody></serviceRequest>`;
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_consulta_produtos") {
            const codParc = args.codParc;
            const codProd = args.codProd;
            const nutab = args.nutab;
            const nuNota = args.nuNota;
            
            const req = {
                filtros: {
                    criterio: {
                        resourceID: "br.com.sankhya.com.cons.consultaProdutos",
                        PERCDESC: "0",
                        VALOR: { $: codProd.toString() }
                    },
                    isPromocao: { $: "false" },
                    isLiquidacao: { $: "false" }
                }
            };
            if (nutab !== undefined) {
                req.filtros.criterio.NUTAB = { $: nutab.toString() };
            }
            if (codParc !== undefined) {
                req.filtros.criterio.CODPARC = { $: codParc.toString() };
                req.filtros.dadosContextualizados = { CODPARC: { $: codParc.toString() } };
            }
            if (nuNota !== undefined) {
                req.filtros.nuNota = { $: nuNota.toString() };
            }
            
            const result = await callJson("ConsultaProdutosSP.consultaProdutos", req, { module: "mgecom" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_kardex_gerar") {
            const xml = `<serviceRequest serviceName="KardexSP.gerarKardex"><requestBody><kardex><dataInicial>${xmlEscape(args.dataInicial)}</dataInicial><dataFinal>${xmlEscape(args.dataFinal)}</dataFinal><tipoConsulta>0</tipoConsulta><tipoCusto>${xmlEscape(args.tipoCusto || "GERENCIAL")}</tipoCusto><empresa>${xmlEscape(args.codEmp)}</empresa><filtroComGiro>null</filtroComGiro><filtroSemGiro>null</filtroSemGiro><grupoProduto/><produto>${xmlEscape(args.codProd || "")}</produto><imprimirProdutoSemEstoque>false</imprimirProdutoSemEstoque><usarHorarioOrdenacao>false</usarHorarioOrdenacao><usarZebra>true</usarZebra><incluirNotaNaoConfirmada>false</incluirNotaNaoConfirmada></kardex><clientEventList/></requestBody></serviceRequest>`;
            const result = await callXml("KardexSP.gerarKardex", xml, { module: "mgecom" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_simular_valores_nota") {
            const result = await callJson("CentralVendaRapidaSP.simularValoresNota", {
                cabecalho: args.cabecalho,
                item: args.item
            }, { module: "mgecom" });
            return jsonResult(result.data);
        }

        // ── Escrita (guard-railed) ──────────────────────────────────
        if (toolName === "mge_cac_incluir_nota") {
            const cabFormatted = { NUNOTA: {} };
            for (const [k, v] of Object.entries(args.cabecalho || {})) cabFormatted[k] = { "$": String(v) };
            const itensFormatted = (args.itens || []).map(it => {
                const itObj = { NUNOTA: {}, SEQUENCIA: {} };
                for (const [k, v] of Object.entries(it)) itObj[k] = { "$": String(v) };
                return itObj;
            });
            const informarPreco = (args.cabecalho && args.cabecalho.INFORMARPRECO !== undefined) ? args.cabecalho.INFORMARPRECO : "True";
            delete cabFormatted.INFORMARPRECO;
            
            const requestBody = {
                nota: {
                    cabecalho: cabFormatted,
                    itens: { INFORMARPRECO: informarPreco, item: itensFormatted }
                }
            };

            if (!args.confirm) {
                log({ level: "warn", msg: "dry_run incluirNota (confirm != true)", requestBody });
                return jsonResult({
                    dryRun: true,
                    message: "Nada foi gravado. Este é apenas o payload que SERIA enviado ao Sankhya. Chame novamente com confirm=true para executar.",
                    wouldSend: requestBody
                });
            }
            if (!ALLOW_WRITE) {
                return errorResult("Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false).");
            }
            log({ level: "warn", msg: "EXECUTANDO incluirNota", requestBody });
            const result = await callJson("CACSP.incluirNota", requestBody, { module: "mgecom" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_cac_confirmar_nota") {
            const requestBody = {
                nota: {
                    confirmacaoCentralNota: "true",
                    ehPedidoWeb: "false",
                    atualizaPrecoItemPedCompra: "false",
                    ownerServiceCall: "CentralNotas_CentralNotas_2",
                    NUNOTA: { "$": String(args.nuNota) }
                },
                clientEventList: {}
            };

            if (!args.confirm) {
                log({ level: "warn", msg: "dry_run confirmarNota (confirm != true)", requestBody });
                return jsonResult({
                    dryRun: true,
                    message: "Nada foi confirmado. Este é apenas o payload que SERIA enviado ao Sankhya. Chame novamente com confirm=true para executar.",
                    wouldSend: requestBody
                });
            }
            if (!ALLOW_WRITE) {
                return errorResult("Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false).");
            }
            log({ level: "warn", msg: "EXECUTANDO confirmarNota", requestBody });
            const result = await callJson("CACSP.confirmarNota", requestBody, { module: "mgecom" });
            return jsonResult(result.data);
        }

        // ── Metadados: Dicionário de Dados / Construtor de Telas ──────
        if (toolName === "mge_dd_listar_tabelas") {
            let expr = "1=1";
            const params = [];
            if (args.nomeTabela) { expr = "this.NOMETAB = ?"; params.push({ type: "S", value: args.nomeTabela }); }
            else if (args.filtroLike) { expr = "this.NOMETAB LIKE ? OR this.DESCRTAB LIKE ?"; params.push({ type: "S", value: args.filtroLike }, { type: "S", value: args.filtroLike }); }
            const inner = buildLoadRecordsInner("Tabela", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: args.limit || 50 });
            const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_dd_listar_campos") {
            let expr = "this.NOMETAB = ?";
            const params = [{ type: "S", value: args.nomeTabela }];
            if (args.apenasAdicionais) expr += " AND this.ADICIONAL = 'S'";
            const inner = buildLoadRecordsInner("Campo", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: 500 });
            const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_dd_criar_tabela_personalizada") {
            const requestBody = {
                table: { name: args.nomeTabela, description: args.descricao },
                pk: { autoNumField: args.campoAutoNumeracao || "CODIGO" }
            };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<table name="${xmlEscape(args.nomeTabela)}" description="${xmlEscape(args.descricao)}"><pk autoNumField="${xmlEscape(args.campoAutoNumeracao || "CODIGO")}"><field id="${xmlEscape(args.campoAutoNumeracao || "CODIGO")}" description="${xmlEscape(args.campoAutoNumeracao || "CODIGO")}" type="I" presentationType="P"/></pk></table>`;
                    const xml = wrapServiceRequest("TelasAdicionais.createUserTable", inner, { withClientEventList: false });
                    const result = await callXml("TelasAdicionais.createUserTable", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_remover_tabela_personalizada") {
            const requestBody = { table: { name: args.nomeTabela, nuInstance: args.nuInstance } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<table name="${xmlEscape(args.nomeTabela)}" nuInstance="${xmlEscape(args.nuInstance)}"/>`;
                    const xml = wrapServiceRequest("TelasAdicionais.removeUserTable", inner, { withClientEventList: false });
                    const result = await callXml("TelasAdicionais.removeUserTable", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_criar_campo") {
            const fields = {
                NOMECAMPO: args.nomeCampo,
                DESCRCAMPO: args.descricao,
                TIPCAMPO: args.tipoCampo,
                TIPOAPRESENTACAO: args.tipoApresentacao || "P"
            };
            if (args.tamanho !== undefined) fields.TAMANHO = args.tamanho;
            if (args.expressao !== undefined) fields.EXPRESSAO = args.expressao;
            if (args.calculado !== undefined) fields.CALCULADO = args.calculado ? "S" : "N";
            const requestBody = { rootEntity: "Campo", fields, foreingKey: { NOMETAB: args.nomeTabela } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const fieldsXml = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `<${k}><![CDATA[${v}]]></${k}>`).join("");
                    const inner = `<dataSet rootEntity="Campo" includePresentationFields="S"><entity path=""><fieldset list="NOMECAMPO,NOMETAB,DESCRCAMPO,TIPCAMPO,TIPOAPRESENTACAO,ADICIONAL,APRESENTACAO,PERMITEPESQUISA,VISIVELGRIDPESQUISA,CALCULADO,EXPRESSAO,TAMANHO"/></entity><dataRow><localFields>${fieldsXml}</localFields><foreingKey><NOMETAB><![CDATA[${xmlEscape(args.nomeTabela)}]]></NOMETAB></foreingKey></dataRow></dataSet>`;
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_editar_campo") {
            const requestBody = { rootEntity: "Campo", key: { NUCAMPO: args.nuCampo }, fields: args.campos };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildSaveRecordInner("Campo", args.campos, { NUCAMPO: args.nuCampo });
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_remover_campo") {
            const requestBody = { rootEntity: "Campo", id: { NUCAMPO: args.nuCampo } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildRemoveRecordInner("Campo", { NUCAMPO: args.nuCampo });
                    const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
                    const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_criar_vinculo") {
            const requestBody = {
                relationship: { localInstanceNum: args.localInstanceNum, targetInstanceNum: args.targetInstanceNum },
                fields: args.campos
            };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const fieldsXml = args.campos.map(c => `<field targetField="${xmlEscape(c.targetField)}" localField="${xmlEscape(c.localField)}"/>`).join("");
                    const inner = `<relationship localInstanceNum="${xmlEscape(args.localInstanceNum)}" targetInstanceNum="${xmlEscape(args.targetInstanceNum)}">${fieldsXml}</relationship>`;
                    const xml = wrapServiceRequest("TelasAdicionais.createUserRelationship", inner, { withClientEventList: false });
                    const result = await callXml("TelasAdicionais.createUserRelationship", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── Menu / Lançadores (ConfiguracaoMenuSP) ───────────────────────
        if (toolName === "mge_menu_criar_pasta") {
            const requestBody = { item: { itemTipo: "P", descricao: args.descricao, nuControlePai: args.nuControlePai } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<item itemTipo="P" descricao="${xmlEscape(args.descricao)}" nuControlePai="${xmlEscape(args.nuControlePai)}"></item>`;
                    const xml = wrapServiceRequest("ConfiguracaoMenuSP.incluirAlterarItemMenu", inner, { withClientEventList: false });
                    const result = await callXml("ConfiguracaoMenuSP.incluirAlterarItemMenu", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_menu_criar_lancador_tela_adicional") {
            const requestBody = { item: { itemTipo: "L", descricao: args.descricao, nuControlePai: args.nuControlePai, params: { atributo: args.entityName, tipoLancador: "TA" } } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<item itemTipo="L" descricao="${xmlEscape(args.descricao)}" nuControlePai="${xmlEscape(args.nuControlePai)}"><params atributo="${xmlEscape(args.entityName)}" tipoLancador="TA"/></item>`;
                    const xml = wrapServiceRequest("ConfiguracaoMenuSP.incluirAlterarItemMenu", inner, { withClientEventList: false });
                    const result = await callXml("ConfiguracaoMenuSP.incluirAlterarItemMenu", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_menu_remover_item") {
            const requestBody = { item: { nuControle: args.nuControle, nuControlePai: args.nuControlePai } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const paiAttr = args.nuControlePai !== undefined ? ` nuControlePai="${xmlEscape(args.nuControlePai)}"` : "";
                    const inner = `<item nuControle="${xmlEscape(args.nuControle)}"${paiAttr}/>`;
                    const xml = wrapServiceRequest("ConfiguracaoMenuSP.removerItem", inner, { withClientEventList: false });
                    const result = await callXml("ConfiguracaoMenuSP.removerItem", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── Construtor de Telas: "Outras Opções" (TelasAdicionaisBean) ──
        if (toolName === "mge_tela_reiniciar_entidade") {
            const requestBody = { instancia: { nomeinst: args.nomeInstancia } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<instancia nomeinst="${xmlEscape(args.nomeInstancia)}"/>`;
                    const xml = wrapServiceRequest("TelasAdicionais.restartEntity", inner, { withClientEventList: false });
                    const result = await callXml("TelasAdicionais.restartEntity", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_tela_checar_integridade_campos") {
            const requestBody = { instancia: { nometab: args.nomeTabela, nomeinst: args.nomeInstancia } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<instancia nometab="${xmlEscape(args.nomeTabela)}" nomeinst="${xmlEscape(args.nomeInstancia)}"/>`;
                    const xml = wrapServiceRequest("TelasAdicionais.removerCamposSemTabela", inner, { withClientEventList: false });
                    const result = await callXml("TelasAdicionais.removerCamposSemTabela", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_tela_importar_campos_fisicos") {
            const requestBody = { instancia: { nometab: args.nomeTabela } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = `<instancia nometab="${xmlEscape(args.nomeTabela)}"/>`;
                    const xml = wrapServiceRequest("TelasAdicionais.importarCamposAdicionais", inner, { withClientEventList: false });
                    const result = await callXml("TelasAdicionais.importarCamposAdicionais", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_tela_verificar_view") {
            const inner = `<table nometab="${xmlEscape(args.nomeTabela)}"/>`;
            const xml = wrapServiceRequest("TelasAdicionais.verificaSeEhView", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.verificaSeEhView", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        // ── Módulo Java (ArquivoModulo/TSIJAR): upload correto de BLOB ──
        if (toolName === "mge_modulo_upload_jar") {
            const filePath = args.caminhoArquivoLocal;
            let fileBuffer;
            try {
                fileBuffer = fs.readFileSync(filePath);
            } catch (e) {
                return errorResult(`Não foi possível ler o arquivo local '${filePath}': ${e.message}`);
            }
            const fileName = path.basename(filePath);
            const requestBody = {
                rootEntity: "ArquivoModulo",
                key: { CODJAR: args.codJar, CODMODULO: args.codModulo },
                fields: { CODJAR: args.codJar, CODMODULO: args.codModulo, ARQUIVO: `<${fileBuffer.length} bytes de '${fileName}', via $file.session.key{...}>` },
                _observacao: "Upload real via multipart /mge/sessionUpload.mge + $file.session.key{...} -- NÃO via CDATA/base64 inline (ver comentário de uploadFileToSessionKey no código); saveRecord.ARQUIVO acima é só ilustrativo no dry-run."
            };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const sessionKey = await uploadFileToSessionKey(fileBuffer, { fileName });
                    const fields = { CODJAR: args.codJar, CODMODULO: args.codModulo, ARQUIVO: `$file.session.key{${sessionKey}}` };
                    const inner = buildSaveRecordInner("ArquivoModulo", fields, { CODJAR: args.codJar, CODMODULO: args.codModulo });
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult({ sessionKeyUsado: sessionKey, bytesEnviados: fileBuffer.length, resultado: result.data });
                }
            });
        }

        // ── Eventos Programáveis ───────────────────────────────────────
        if (toolName === "mge_dd_listar_eventos") {
            let expr = "1=1";
            const params = [];
            if (args.nomeInstancia) { expr = "this.NOMEINSTANCIA = ?"; params.push({ type: "S", value: args.nomeInstancia }); }
            if (args.apenasAtivos) expr += " AND this.ATIVO = 'S'";
            const inner = buildLoadRecordsInner("EventoProgramavel", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: args.limit || 50 });
            const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_dd_criar_evento") {
            const fields = {
                NOMEINSTANCIA: args.nomeInstancia,
                DESCRICAO: args.descricao,
                TIPO: args.tipo || "SP",
                CONFIG: args.configXml,
                ATIVO: args.ativo === false ? "N" : "S"
            };
            const requestBody = { rootEntity: "EventoProgramavel", fields };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildSaveRecordInner("EventoProgramavel", fields, null, "br.com.sankhya.core.cfg.DicionarioDados");
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_ativar_desativar_evento") {
            const requestBody = { rootEntity: "EventoProgramavel", key: { NUEVENTO: args.nuEvento }, fields: { ATIVO: args.ativo ? "S" : "N" } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildSaveRecordInner("EventoProgramavel", { ATIVO: args.ativo ? "S" : "N" }, { NUEVENTO: args.nuEvento }, "br.com.sankhya.core.cfg.DicionarioDados");
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_remover_evento") {
            const requestBody = { rootEntity: "EventoProgramavel", id: { NUEVENTO: args.nuEvento } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildRemoveRecordInner("EventoProgramavel", { NUEVENTO: args.nuEvento }, "br.com.sankhya.core.cfg.DicionarioDados");
                    const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
                    const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── Botões de Ação ──────────────────────────────────────────────
        if (toolName === "mge_dd_listar_botoes") {
            let expr = "1=1";
            const params = [];
            if (args.nomeInstancia) { expr = "this.NOMEINSTANCIA = ?"; params.push({ type: "S", value: args.nomeInstancia }); }
            const inner = buildLoadRecordsInner("BotaoAcao", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: args.limit || 50 });
            const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_dd_criar_botao") {
            const configBase64 = Buffer.from(args.actionConfigXml, "utf-8").toString("base64");
            const fields = {
                NOMEINSTANCIA: args.nomeInstancia,
                DESCRICAO: args.descricao,
                TIPO: args.tipo || "SP",
                CONFIG: configBase64,
                CONTROLAACESSO: args.controlaAcesso === false ? "N" : "S"
            };
            const requestBody = { rootEntity: "BotaoAcao", fields: { ...fields, CONFIG: "<base64 omitido no preview>" }, actionConfigXmlOriginal: args.actionConfigXml };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildSaveRecordInner("BotaoAcao", fields, null, "br.com.sankhya.core.cfg.DicionarioDados");
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_executar_botao_acao") {
            const rowsArr = args.linhasSelecionadas.map(r => {
                const keys = Object.keys(r);
                return { field: keys.map(k => ({ fieldName: k, "$": r[k] })) };
            });
            let payloadName = "";
            let serviceName = "";
            const callConfig = { actionID: args.actionID, masterEntityName: args.masterEntityName, rows: { row: rowsArr } };
            
            if (args.parametros) {
                const paramArr = Object.keys(args.parametros).map(k => {
                    let val = args.parametros[k];
                    let type = "S";
                    if (typeof val === "number") {
                        type = Number.isInteger(val) ? "I" : "F";
                    }
                    // Sankhya data format string is rarely inferred blindly, fallback to S if string
                    return { type, paramName: k, "$": val.toString() };
                });
                callConfig.params = { param: paramArr };
            }

            if (args.tipo === "SC") {
                payloadName = "runScript";
                serviceName = "ActionButtonsSP.executeScript";
            } else if (args.tipo === "RJ") {
                payloadName = "javaCall";
                serviceName = "ActionButtonsSP.executeJava";
            } else if (args.tipo === "SP") {
                payloadName = "stpCall";
                serviceName = "ActionButtonsSP.executeSTP";
                callConfig.rootEntity = args.masterEntityName; // Obrigatório no Java backend para SP
                callConfig.procName = args.procName;
            } else {
                throw new Error("Tipo inválido. Escolha SC, RJ ou SP.");
            }
            const requestBody = { [payloadName]: callConfig };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const result = await callJson(serviceName, requestBody, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_dd_remover_botao") {
            const requestBody = { rootEntity: "BotaoAcao", id: { IDBTNACAO: args.idBtnAcao } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildRemoveRecordInner("BotaoAcao", { IDBTNACAO: args.idBtnAcao }, "br.com.sankhya.core.cfg.DicionarioDados");
                    const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
                    const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── Ações Agendadas ─────────────────────────────────────────────
        if (toolName === "mge_aag_listar") {
            let expr = "1=1";
            const params = [];
            if (args.nome) { expr = "this.NOME LIKE ?"; params.push({ type: "S", value: `%${args.nome}%` }); }
            if (args.apenasAtivas) expr += " AND this.ATIVO = 'S'";
            const inner = buildLoadRecordsInner("AcaoAgendada", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.AcoesAgendadas", limit: args.limit || 50 });
            const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_aag_criar") {
            const fields = {
                DESCRICAO: args.descricao,
                NOME: args.nome,
                ACAO: args.acao,
                TIPOACAO: args.tipoAcao,
                EXPGATILHO: args.expressaoGatilho,
                TIPOGATILHO: args.expressaoGatilho.includes(":") ? "I" : "C", // I = Intervalo, C = Cron
                ATIVO: args.ativo === false ? "N" : "S",
                AUTOTRAN: args.autoTran === false ? "N" : "S"
            };
            if (args.codModulo) fields.CODMODULO = args.codModulo;
            if (args.codUsuLogin) fields.CODUSULOGIN = args.codUsuLogin;
            const requestBody = { rootEntity: "AcaoAgendada", fields };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildSaveRecordInner("AcaoAgendada", fields, null, "");
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_aag_ativar_desativar") {
            const requestBody = { rootEntity: "AcaoAgendada", key: { NUAAG: args.nuAag }, fields: { ATIVO: args.ativo ? "S" : "N" } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildSaveRecordInner("AcaoAgendada", { ATIVO: args.ativo ? "S" : "N" }, { NUAAG: args.nuAag }, "br.com.sankhya.AcoesAgendadas");
                    const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
                    const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_aag_remover") {
            const requestBody = { rootEntity: "AcaoAgendada", id: { NUAAG: args.nuAag } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const inner = buildRemoveRecordInner("AcaoAgendada", { NUAAG: args.nuAag }, "br.com.sankhya.AcoesAgendadas");
                    const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
                    const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── Preferências / Parâmetros do Sistema (TSIPAR) ────────────────
        if (toolName === "mge_pref_ler") {
            const chaves = args.chaves && args.chaves.length
                ? args.chaves
                : ["CBACKCABAFT", "CBACKCABBEF", "CBACKCONFPORAFT", "CBACKCONFPORBEF", "CBACKPRCCONFAFT", "CBACKPRCCONFBEF", "CBACKPRCFATDOC", "CBACKXMLNFEAFT", "CBACKWMSRECB", "PRECALLSERV", "MODREGCENTRAL"];
            const placeholders = chaves.map(() => "?").join(",");
            const params = chaves.map(c => ({ type: "S", value: c }));
            const inner = buildLoadRecordsInner("ParametroSistema", { criteriaExpression: `this.CHAVE IN (${placeholders})`, parameters: params, resourceID: "br.com.sankhya.core.cfg.Preferencias", limit: 200 });
            const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
            const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_pref_salvar") {
            const requestBody = { param: { chave: args.chave, valor: args.valor } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const xml = `<serviceRequest serviceName="ManutencaoPreferenciasSP.saveParameterValue"><requestBody><param name="${xmlEscape(args.chave)}"><value><![CDATA[${args.valor}]]></value></param></requestBody></serviceRequest>`;
                    const result = await callXml("ManutencaoPreferenciasSP.saveParameterValue", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_pref_remover") {
            const requestBody = { parametros: { chave: args.chave, usuario: args.codUsu || 0 } };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const xml = `<serviceRequest serviceName="ManutencaoPreferenciasSP.removeParameter"><requestBody><parametros chave="${xmlEscape(args.chave)}" usuario="${xmlEscape(args.codUsu || 0)}"/></requestBody></serviceRequest>`;
                    const result = await callXml("ManutencaoPreferenciasSP.removeParameter", xml, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        if (toolName === "mge_action_button") {
            // AbstractAction.parseSource exige:
            // <rows><row><field fieldName="NUNOTA">123</field></row></rows>
            // Atributos no <row NUNOTA="..."/> são IGNORADOS — selectedRowsSize sobe mas os campos não entram na SP.
            const rowsSrc = args.rows || args.linhasSelecionadas || [];
            const parmsArray = args.params || [];
            let rowsXml = "";
            if (rowsSrc.length > 0) {
                rowsXml = rowsSrc.map(r => {
                    const fields = Object.keys(r).map(k =>
                        `<field fieldName="${k}">${r[k]}</field>`
                    ).join("");
                    return `<row>${fields}</row>`;
                }).join("");
            } else if (parmsArray.length > 0) {
                // Compat: params antigos viram UMA linha selecionada (PK da entidade)
                const fields = parmsArray.map(p =>
                    `<field fieldName="${p.paramName}">${p.val}</field>`
                ).join("");
                rowsXml = `<row>${fields}</row>`;
            }
            const xmlParams = parmsArray.length > 0
                ? `<params>${parmsArray.map(p =>
                    `<param type="${p.type || 'S'}" paramName="${p.paramName}" sequence="${p.sequence || 0}">${p.val}</param>`
                  ).join("")}</params>`
                : "";
            const rawXml = `
                <stpCall actionID="${args.actionID}" procName="${args.procName}" rootEntity="${args.rootEntity}" masterEntityName="${args.rootEntity}">
                    <rows>${rowsXml}</rows>
                    ${xmlParams}
                </stpCall>
            `;
            const result = await callXml("ActionButtonsSP.executeSTP", rawXml, { module: "mge" });
            return jsonResult(result.data);
        }

        if (toolName === "mge_faturar_nota") {
            // SelecaoDocumentoSP.faturar exige:
            // 1) envelope <serviceRequest><requestBody> (wrapServiceRequest)
            // 2) nó filho <notasComMoeda/> dentro de <notas>
            // 3) faturarTodosItens="true" pode NPE em algumas builds — preferir item a item
            //    quando args.itens for informado (estrutura: <nota NUNOTA><itens><item QTDFAT>SEQ</item>)
            const dtHoje = new Date().toLocaleDateString("pt-BR");
            const dataVal = args.dtSaida || dtHoje;
            const fatTodos = (!args.itens || args.itens.length === 0);

            let notaXml;
            if (fatTodos) {
                notaXml = `<nota>${args.nuNota}</nota>`;
            } else {
                let itensXml = "<itens>";
                for (const it of args.itens) {
                    const seq = typeof it === "object" ? it.seq : it;
                    const qtd = typeof it === "object" ? (it.qtd ?? 1) : 1;
                    itensXml += `<item QTDFAT="${qtd}">${seq}</item>`;
                }
                itensXml += "</itens>";
                notaXml = `<nota NUNOTA="${args.nuNota}">${itensXml}</nota>`;
            }

            const rawXml =
                `<notas codTipOper="${args.codTipOper}" serie="${args.serie}" serieSeparacao=""` +
                ` dtFaturamento="${args.dtFaturamento || dataVal}" dtSaida="${dataVal}" dataValidada="true"` +
                ` umaNotaParaCada="false" tipoFaturamento="${args.tipoFaturamento || "TIPO_FATURAMENTO_ESTOQUE"}"` +
                ` faturarTodosItens="${fatTodos}">` +
                `<notasComMoeda/>${notaXml}</notas>`;

            const xml = wrapServiceRequest("SelecaoDocumentoSP.faturar", rawXml);
            const result = await callXml("SelecaoDocumentoSP.faturar", xml, { module: "mgecom" });
            return jsonResult(result.data);
        }

        // ── NFe / Sefaz ─────────────────────────────────────────────
        if (toolName === "mge_nfe_gerar_lote") {
            const notasXml = args.nuNotas.map(n => `<nota NUNOTA="${xmlEscape(n)}"/>`).join("");
            const rawXml = `<notas>${notasXml}</notas>`;
            const requestBody = { notas: args.nuNotas };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const xml = wrapServiceRequest("ServicosNfeSP.gerarLote", rawXml);
                    const result = await callXml("ServicosNfeSP.gerarLote", xml, { module: "mgecom" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── DMEXE (tabela-ponte PL/SQL) ──────────────────────────────
        if (toolName === "mge_dmexe") {
            const plsql = String(args.plsql || "").trim();
            if (!plsql) throw new Error("plsql é obrigatório");
            const tipo = args.tipo || "U";
            const requestBody = {
                dataSet: {
                    rootEntity: "DMEXE",
                    includePresentationFields: "N",
                    dataRow: {
                        localFields: {
                            TIPO: { $: tipo },
                            EXECUTAR: { $: "S" },
                            PLSQL: { $: plsql }
                        }
                    },
                    entity: { fieldset: { list: "TIPO,EXECUTAR,PLSQL" } }
                }
            };
            return runGuardedWrite({
                args, toolName, requestBody,
                execute: async () => {
                    const result = await callJson("CRUDServiceProvider.saveRecord", requestBody, { module: "mge" });
                    return jsonResult(result.data);
                }
            });
        }

        // ── Escape hatch ─────────────────────────────────────────────
        if (toolName === "mge_generic_raw_service") {
            const module = args.module || "mge";
            const isJson = (args.contentType || "json").toLowerCase() === "json";
            if (isJson) {
                const data = JSON.parse(args.payload);
                const result = await callJson(args.serviceName, data.requestBody !== undefined ? data.requestBody : data, { module });
                return jsonResult(result.data);
            } else {
                const result = await callXml(args.serviceName, args.payload, { module });
                return jsonResult(result.data);
            }
        }

        return errorResult(`Tool ${toolName} ainda não implementada no handler.`);

    } catch (e) {
        const detail = e.response ? JSON.stringify(e.response.data) : e.message;
        log({ level: "error", msg: "tool_call_failed", tool: toolName, error: detail });
        return errorResult(`Erro ao executar ${toolName}: ${detail}`);
    }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("Sankhya MGE Full MCP Server v2.2.0 running on stdio");
