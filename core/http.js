// ───────────────────────── HTTP helpers (auto re-login) ─────────────────────────
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor
// para o arquivo monolítico original).
import axios from "axios";
import { mesmoServidor } from "./mesmo-servidor.js";
import { GravacaoSemResposta, conferirPagina, ehGravacao, erroDeEnvio, sessaoRecusada } from "./gravacao-sem-resposta.js";
import FormData from "form-data";
import { BASE_URL, HTTP_TIMEOUT_MS, MAX_RELOGIN_RETRIES, ALLOW_WRITE, log, xmlEscape } from "./config.js";
import { getSession, looksLikeSessionExpired, isSuccessStatus, extractErrorMessage } from "./session.js";
import { precisaPaginar, paginarLoadRecords } from "./gateway-paging.js";
import { isGatewayConfigured, gatewayAttachMode, gatewayTokenHeader, looksLikeGatewayGate, noteGate, pediuToken, getGatewayToken, isGatewayTransport, gatewayApiBase } from "./gateway.js";

// resourceID (opcional) vai na URL, como os clientes Flex/HTML5 do produto fazem:
// em versões com a camada de autorização, gravar entidades do dicionário
// (BotaoAcao, EventoProgramavel, Instancia...) sem a tela de origem volta
// "Erro interno. Não autorizado." mesmo para o SUP.
// retrySession 'status3': só renova a sessão e repete quando o Sankhya devolve status 3
// (sessão recusada antes de executar o serviço). Usado no executeJava, onde a ação pode
// gravar: um erro da própria ação com "autorizado" no texto não pode disparar uma
// segunda execução. true = detecção ampla (looksLikeSessionExpired); false = nunca.
function sessionRejected(data, retrySession) {
    if (retrySession === 'status3') return String(data?.status) === '3';
    return !!retrySession && looksLikeSessionExpired(data);
}

// A resposta põe a sessão em dúvida? Numa gravação sem prova da recusa, renova para a próxima chamada e não reenvia.
const sessaoDuvidosa = (data) => isStatus3(data) || (typeof data === "string" && looksLikeSessionExpired(data));

const resParam = (resourceID) => resourceID ? `&resourceID=${encodeURIComponent(resourceID)}` : "";

// Status 3 do Sankhya (JSON ou XML): a chamada foi recusada antes de o serviço rodar.
function isStatus3(data) {
    if (typeof data === "string") return /<serviceResponse[^>]*\sstatus="3"/i.test(data);
    return String(data?.status) === "3";
}

// Recusa da própria camada do Gateway (HTTP 4xx com {error:{codigo,descricao}} ou o
// mesmo em XML), ex.: GTW2509 "O atributo offsetPage é obrigatório...". A chamada não
// chegou ao serviço do ERP; a mensagem segue com o código para quem chamou.
class GatewayRejection extends Error {
    constructor(httpStatus, codigo, descricao, data) {
        super(`API Gateway recusou a chamada (${codigo || `HTTP ${httpStatus}`}): ${descricao || 'sem descrição'}`);
        this.name = "GatewayRejection";
        this.httpStatus = httpStatus; this.codigo = codigo || null; this.data = data;
    }
}

function gatewayRejectionOf(e) {
    const status = e.response?.status;
    const data = e.response?.data;
    if (!status || status < 400 || status >= 500 || data == null) return null;
    let codigo = data?.error?.codigo, descricao = data?.error?.descricao;
    if (!codigo && typeof data === "string") {
        codigo = /<codigo>([^<]*)<\/codigo>/i.exec(data)?.[1];
        descricao = /<descricao>([^<]*)<\/descricao>/i.exec(data)?.[1];
    }
    if (!codigo && !descricao) return null;
    return new GatewayRejection(status, codigo, descricao, data);
}

// Transporte API Gateway (#141). Mesmo contrato de service.sbr, com Bearer no lugar
// de mgeSession/cookie. Repete UMA vez, com token novo, só quando a chamada não
// chegou a rodar: HTTP 401 do Gateway (token recusado) ou status 3 do ERP. Nunca
// repete depois de a ação responder (mesma regra do retrySession 'status3', #137).
async function postViaGateway(serviceName, body, { module, resourceID, retrySession, timeoutMs, prazo, json, charset = "UTF-8", leitura = false }) {
    let force = false;
    for (let attempt = 0; ; attempt++) {
        const token = await getGatewayToken({ force });
        const url = `${gatewayApiBase()}/${module}/service.sbr?serviceName=${serviceName}${json ? "&outputType=json" : ""}${resParam(resourceID)}`;
        const headers = json
            ? { "Authorization": `Bearer ${token}`, "Content-Type": "application/json;charset=UTF-8", "Accept": "application/json" }
            : { "Authorization": `Bearer ${token}`, "Content-Type": `text/xml;charset=${charset}` };
        const start = Date.now();
        try {
            const r = await noPrazo(prazo, timeoutMs, (timeout) => axios.post(url, json ? { serviceName, requestBody: body } : body, { headers, timeout, ...mesmoServidor(url) }));
            log({ level: "info", tool: serviceName, durationMs: Date.now() - start, status: json ? r.data?.status : undefined, via: "gateway" });
            if (attempt === 0 && retrySession && isStatus3(r.data) && (!ehGravacao(serviceName, { leitura }) || sessaoRecusada(r.data, serviceName))) { force = true; continue; }
            if (attempt === 0 && retrySession && sessaoDuvidosa(r.data)) await getGatewayToken({ force: true }).catch(() => {});
            conferirPagina(r.data, serviceName, { leitura });
            return r;
        } catch (e) {
            const status = e.response?.status;
            log({ level: "error", tool: serviceName, error: e.message, httpStatus: status, via: "gateway" });
            const recusa = gatewayRejectionOf(e);
            // 401 sem o código do Gateway (GTW...) não prova que a gravação foi barrada antes do ERP
            const semProva = status === 401 && !/^GTW\d+$/.test(recusa?.codigo ?? '') && ehGravacao(serviceName, { leitura });
            const erro = (!semProva && recusa) || erroDeEnvio(e, serviceName, { leitura });
            if (attempt === 0 && status === 401) {
                if (!(erro instanceof GravacaoSemResposta)) { force = true; continue; }
                await getGatewayToken({ force: true }).catch(() => {}); // a próxima chamada já sai com token novo
            }
            throw erro;
        }
    }
}

// Envia dentro do prazo e desconta só o tempo do envio: login e token não gastam o prazo da consulta.
async function noPrazo(prazo, timeoutMs, enviar) {
    if (!prazo) return enviar(timeoutMs);
    const inicio = Date.now();
    try { return await enviar(Math.max(1, prazo.restaMs)); } finally { prazo.restaMs -= Date.now() - inicio; }
}

// prazo: { restaMs } dividido entre várias chamadas (core/relay.js); vale no lugar de timeoutMs.
// leitura: true quando o serviço costuma gravar, mas esta chamada só lê (consulta pelo executeJava).
// timeoutMs: limite desta chamada; o padrão é SANKHYA_HTTP_TIMEOUT_MS. Serviços que montam
// arquivos no servidor (ex.: AdministracaoServidorSP.getLog) passam um limite maior.
async function callJson(serviceName, requestBody, { module = "mge", resourceID = null, retrySession = true, timeoutMs = HTTP_TIMEOUT_MS, prazo = null, leitura = false } = {}) {
    if (isGatewayTransport()) {
        try {
            const r = await postViaGateway(serviceName, requestBody, { module, resourceID, retrySession, timeoutMs, prazo, json: true, leitura });
            return { ok: isSuccessStatus(r.data), data: r.data, error: extractErrorMessage(r.data) };
        } catch (e) {
            // recusa do Gateway vira resultado com erro, como o status 0 do ERP
            if (e instanceof GatewayRejection) return { ok: false, data: e.data, error: e.message };
            throw e;
        }
    }
    let session = await getSession();
    let lastResult = null;
    let attachToken = (gatewayAttachMode() === "always" || pediuToken()) && isGatewayConfigured();
    let gwRetried = false;
    for (let attempt = 0; attempt <= MAX_RELOGIN_RETRIES; attempt++) {
        // mgeSession na URL é obrigatório para o módulo mgecom (o Cookie sozinho não
        // autentica nele); mantemos os dois (cookie + query param) por compatibilidade.
        const url = `${BASE_URL}/${module}/service.sbr?serviceName=${serviceName}&outputType=json&mgeSession=${session}${resParam(resourceID)}`;
        const headers = { "Cookie": `JSESSIONID=${session}`, "Content-Type": "application/json;charset=UTF-8", "Accept": "application/json" };
        if (attachToken) {
            try { const h = await gatewayTokenHeader(); if (h) headers[h.name] = h.value; }
            catch (e) { log({ level: "error", tool: "gateway", error: e.message }); }
        }
        const payload = { serviceName, requestBody };
        const start = Date.now();
        try {
            const r = await noPrazo(prazo, timeoutMs, (timeout) => axios.post(url, payload, { headers, timeout, ...mesmoServidor(url) }));
            log({ level: "info", tool: serviceName, durationMs: Date.now() - start, status: r.data?.status });
            if (sessionRejected(r.data, retrySession) && attempt < MAX_RELOGIN_RETRIES) {
                if (!ehGravacao(serviceName, { leitura }) || sessaoRecusada(r.data, serviceName)) { session = await getSession(true); continue; }
            }
            if (retrySession && attempt < MAX_RELOGIN_RETRIES && ehGravacao(serviceName, { leitura }) && sessaoDuvidosa(r.data)) await getSession(true).catch(() => {});
            conferirPagina(r.data, serviceName, { leitura });
            // Opção C: trava do Gateway detectada -> obtém o access_token e re-tenta uma vez com o header `token`.
            // Gravação não é reenviada: o texto não prova que ela foi barrada. A próxima chamada já leva o token.
            if (!isSuccessStatus(r.data) && looksLikeGatewayGate(r.data)) {
                noteGate(r.data, serviceName);
                if (isGatewayConfigured() && !gwRetried && attempt < MAX_RELOGIN_RETRIES && !ehGravacao(serviceName, { leitura })) {
                    gwRetried = true;
                    attachToken = true;
                    try { await getGatewayToken({ force: true }); continue; }
                    catch (e) { log({ level: "error", tool: "gateway", error: e.message }); }
                }
            }
            lastResult = { ok: isSuccessStatus(r.data), data: r.data, error: extractErrorMessage(r.data) };
            return lastResult;
        } catch (e) {
            const status = e.response?.status;
            log({ level: "error", tool: serviceName, error: e.message, httpStatus: status });
            const erro = erroDeEnvio(e, serviceName, { leitura });
            if (retrySession && (status === 401 || status === 403) && attempt < MAX_RELOGIN_RETRIES) {
                if (!(erro instanceof GravacaoSemResposta)) { session = await getSession(true); continue; }
                await getSession(true).catch(() => {});
            }
            throw erro;
        }
    }
    return lastResult;
}

async function callXml(serviceName, xmlBody, { module = "mge", charset = "UTF-8", resourceID = null, retrySession = true } = {}) {
    if (isGatewayTransport()) {
        const post = async (body) => (await postViaGateway(serviceName, body, { module, resourceID, retrySession, timeoutMs: HTTP_TIMEOUT_MS, json: false, charset })).data;
        // loadRecords sem offsetPage: o Gateway exige página; o MCP junta as páginas (#143)
        if (precisaPaginar(serviceName, xmlBody)) return { ok: true, data: await paginarLoadRecords(xmlBody, post) };
        return { ok: true, data: await post(xmlBody) };
    }
    let session = await getSession();
    let attachToken = (gatewayAttachMode() === "always" || pediuToken()) && isGatewayConfigured();
    let gwRetried = false;
    for (let attempt = 0; attempt <= MAX_RELOGIN_RETRIES; attempt++) {
        const url = `${BASE_URL}/${module}/service.sbr?serviceName=${serviceName}&mgeSession=${session}${resParam(resourceID)}`;
        const headers = { "Cookie": `JSESSIONID=${session}`, "Content-Type": `text/xml;charset=${charset}` };
        if (attachToken) {
            try { const h = await gatewayTokenHeader(); if (h) headers[h.name] = h.value; }
            catch (e) { log({ level: "error", tool: "gateway", error: e.message }); }
        }
        const start = Date.now();
        try {
            const r = await axios.post(url, xmlBody, { headers, timeout: HTTP_TIMEOUT_MS, ...mesmoServidor(url) });
            log({ level: "info", tool: serviceName, durationMs: Date.now() - start });
            if (sessionRejected(r.data, retrySession) && attempt < MAX_RELOGIN_RETRIES) {
                if (!ehGravacao(serviceName) || sessaoRecusada(r.data, serviceName)) { session = await getSession(true); continue; }
            }
            if (retrySession && attempt < MAX_RELOGIN_RETRIES && ehGravacao(serviceName) && sessaoDuvidosa(r.data)) await getSession(true).catch(() => {});
            conferirPagina(r.data, serviceName);
            // Opção C: trava do Gateway detectada na resposta XML -> token + re-tenta uma vez.
            if (looksLikeGatewayGate(r.data)) {
                noteGate(r.data, serviceName);
                if (isGatewayConfigured() && !gwRetried && attempt < MAX_RELOGIN_RETRIES && !ehGravacao(serviceName)) {
                    gwRetried = true;
                    attachToken = true;
                    try { await getGatewayToken({ force: true }); continue; }
                    catch (e) { log({ level: "error", tool: "gateway", error: e.message }); }
                }
            }
            return { ok: true, data: r.data };
        } catch (e) {
            const status = e.response?.status;
            log({ level: "error", tool: serviceName, error: e.message, httpStatus: status });
            const erro = erroDeEnvio(e, serviceName);
            if (retrySession && (status === 401 || status === 403) && attempt < MAX_RELOGIN_RETRIES) {
                if (!(erro instanceof GravacaoSemResposta)) { session = await getSession(true); continue; }
                await getSession(true).catch(() => {});
            }
            throw erro;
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
async function uploadFileToSessionKey(fileBuffer, { fileName = "arquivo.bin", sessionKey, session: pinnedSession, contentType = "application/octet-stream" } = {}) {
    const session = pinnedSession || await getSession();
    const key = sessionKey || `mcpUpload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const form = new FormData();
    form.append("arquivo", fileBuffer, { filename: fileName, contentType });
    const url = `${BASE_URL}/mge/sessionUpload.mge?salvar=S&sessionkey=${encodeURIComponent(key)}&useCache=N&fitem=S`;
    const resp = await axios.post(url, form, {
        headers: { ...form.getHeaders(), "Cookie": `JSESSIONID=${session}` },
        timeout: HTTP_TIMEOUT_MS,
        maxRedirects: 0,
        maxBodyLength: Infinity,
        maxContentLength: Infinity
    });
    // SessionUpload.jsp emits this block only when the servlet marked finish=true.
    // HTTP 200 alone also occurs for login pages and upload error pages.
    if (typeof resp.data !== 'string' || /class\s*=\s*["'][^"']*\berrorMSG\b/i.test(resp.data)
        || !/if\s*\(\s*true\s*\)\s*\{/.test(resp.data)
        || !/window\.close\s*\(\s*\)/.test(resp.data)) {
        throw new Error('O servlet não confirmou o upload na sessão (HTML sem finish=true ou com erro). Nenhum save foi solicitado.');
    }
    log({ level: "info", msg: "upload multipart pra sessionUpload.mge", sessionKey: key, bytes: fileBuffer.length, httpStatus: resp.status });
    return key;
}

// File references belong to one HTTP session: upload e save usam a MESMA sessão.
// Login obrigatório e revalidado: comSessaoFixa refaz o fluxo inteiro (upload + save)
// uma vez se a sessão estiver expirada. É seguro, pois com sessão expirada o ERP não gravou nada.
async function saveJarInSession(fileBuffer, { fileName, codJar, codModulo }) {
    const serviceName = 'DatasetSP.save';
    // A tela Módulos Adicionais (capturada em 11/11 no Social) grava um JAR NOVO sem
    // `pk` e sem CODJAR (o ERP atribui o código); `pk` só vai quando o JAR já existe
    // (substituição). Mandar `pk` de um registro inexistente é outra operação que a tela nunca faz.
    const existe = await callJson("DbExplorerSP.executeQuery", { sql: `SELECT COUNT(*) FROM TSIJAR WHERE CODMODULO = ${Number(codModulo)} AND CODJAR = ${Number(codJar)}` });
    const n = existe.data?.responseBody?.rows?.[0]?.[0];
    const jarExiste = !(existe.ok && Number(n) === 0); // na dúvida, mantém o formato com pk
    const r = await comSessaoFixa(async (session) => {
        const sessionKey = await uploadFileToSessionKey(fileBuffer, { fileName, session });
        const ref = `$file.session.key{${sessionKey}}`;
        const record = jarExiste
            ? { pk: { CODMODULO: String(codModulo), CODJAR: String(codJar) }, foreignKey: { CODMODULO: String(codModulo) },
                values: { '0': String(codModulo), '1': String(codJar), '2': fileName, '3': ref } }
            : { foreignKey: { CODMODULO: String(codModulo) }, values: { '2': fileName, '3': ref } };
        const requestBody = {
            ...(jarExiste ? {} : { dataSetID: '011' }),
            entityName: 'ArquivoModulo', standAlone: false,
            fields: ['CODMODULO', 'CODJAR', 'DESCRICAO', 'ARQUIVO'],
            records: [record],
            ignoreListenerMethods: ''
        };
        const url = `${BASE_URL}/mge/service.sbr?serviceName=${serviceName}&outputType=json&mgeSession=${encodeURIComponent(session)}&resourceID=br.com.sankhya.core.cfg.modulo.java`;
        const response = await axios.post(url, { serviceName, requestBody }, {
            headers: { Cookie: `JSESSIONID=${session}`, 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' },
            timeout: HTTP_TIMEOUT_MS, maxRedirects: 0
        }).catch((e) => { throw erroDeEnvio(e, serviceName); });
        conferirPagina(response.data, serviceName);
        return { sessionKey, data: response.data, formato: jarExiste ? "substituicao (com pk)" : "novo JAR (sem pk, como a tela)" };
    }, { grava: serviceName });
    if (String(r.data?.status) !== '1') {
        // Antes a resposta do ERP era descartada e só sobrava a frase genérica.
        const rawMsg = String(r.data?.statusMessage || r.data?.responseBody?.statusMessage || "");
        let msg = rawMsg;
        if (rawMsg && /^[A-Za-z0-9+/=\s]{8,}$/.test(rawMsg)) {
            const dec = Buffer.from(rawMsg.replace(/\s+/g, ""), "base64").toString("utf8");
            if (dec && !dec.includes("\uFFFD")) msg = dec;
        }
        log({ level: "error", msg: "DatasetSP.save do ArquivoModulo recusado", codModulo, codJar, status: r.data?.status, statusMessage: msg.slice(0, 500) });

        // Causa raiz identificada em 11/11 por análise estática do sankhyaw.ear 4.36b145 +
        // confirmação no server.log real (Social, CODMODULO=262, 14:01:15–14:01:35):
        // DatasetSPBean.save() chama ValidadorAcessosCrud.checkSaveAcess(entityName), que lança
        // org.cranberry.project.exception.CARuntimeException("Erro interno. Não autorizado.")
        // quando a sessão tem isMobileLogin()=true E a entidade é uma das protegidas (tudo indica
        // que ArquivoModulo é uma delas). Esse MCP autentica toda chamada via MobileLoginSP.login
        // (ver doLogin() em core/session.js), que marca a sessão como mobile incondicionalmente
        // (MobileLoginSP.login: "auth.setMobileLogin(true)", sem condição nenhuma nos parâmetros
        // enviados). Não existe, no código inspecionado, um parâmetro de login que evite essa
        // marca, nem um serviço de login JSON alternativo confirmado. Ver detalhe em
        // Agent_IA_Sankhya/estudos/upload-jar-modulo-adicional-datasetsp-save-cranberry/ESTUDO.md
        // seção (h). Decisão do usuário (sessão de 11/11): "a decisão sobre gravar o JAR continua
        // sendo pela tela, não por um bypass" — por isso aqui só identificamos e explicamos a causa
        // real, SEM tentar contornar a validação do servidor.
        if (/erro interno/i.test(msg) && /autorizad/i.test(msg)) {
            throw new Error(`Upload bloqueado pelo servidor (status ${r.data?.status}): "${msg.slice(0, 300)}". ` +
                `Causa provável, confirmada em análise de código + server.log real: o ERP recusa salvar ArquivoModulo ` +
                `quando a sessão foi autenticada via MobileLoginSP.login (como este MCP sempre faz) — é uma validação ` +
                `de servidor (ValidadorAcessosCrud.checkSaveAcess / org.cranberry), não um bug no upload. ` +
                `Não há contorno seguro conhecido: grave este JAR pela tela "Módulos Adicionais" no ERP. ` +
                `Detalhe: Agent_IA_Sankhya/estudos/upload-jar-modulo-adicional-datasetsp-save-cranberry/ESTUDO.md, seção (h).`);
        }
        throw new Error(`DatasetSP.save não confirmou sucesso (status ${r.data?.status ?? "ausente"}): ${msg.slice(0, 500) || "o ERP não enviou statusMessage"}. Confira sessão, permissões e registro no ERP antes de repetir o fluxo completo.`);
    }
    // Confere no banco o que foi gravado: o status 1 sozinho não prova o tamanho do BLOB.
    try {
        const c = await callJson("DbExplorerSP.executeQuery", { sql: `SELECT CODJAR, DBMS_LOB.GETLENGTH(ARQUIVO) FROM TSIJAR WHERE CODMODULO = ${Number(codModulo)} AND DESCRICAO = '${String(fileName).replace(/'/g, "''")}' ORDER BY CODJAR` });
        const rows = c.data?.responseBody?.rows || [];
        r.conferencia = { jarsComEsseNome: rows.map(([cj, bytes]) => ({ codJar: cj, bytes: Number(bytes) })), bytesEnviados: fileBuffer.length,
            ok: rows.some(([, bytes]) => Number(bytes) === fileBuffer.length) };
    } catch (e) { r.conferencia = { erro: `Não consegui conferir no banco: ${e.message}` }; }
    return r;
}

// Chamada XML presa a uma sessão já aberta, sem relogin: usada quando o serviço
// lê algo guardado nessa sessão (arquivo do sessionUpload, arquivo gerado para
// download). Trocar de sessão no meio perderia a referência.
async function callXmlInSession(serviceName, xmlBody, session, { module = "mge" } = {}) {
    const url = `${BASE_URL}/${module}/service.sbr?serviceName=${serviceName}&mgeSession=${session}`;
    const start = Date.now();
    const r = await axios.post(url, xmlBody, {
        headers: { "Cookie": `JSESSIONID=${session}`, "Content-Type": "text/xml;charset=UTF-8" },
        timeout: HTTP_TIMEOUT_MS, ...mesmoServidor(url)
    }).catch((e) => { throw erroDeEnvio(e, serviceName); });
    log({ level: "info", tool: serviceName, durationMs: Date.now() - start, pinnedSession: true });
    conferirPagina(r.data, serviceName);
    return { ok: true, data: r.data };
}

// Executa um fluxo que precisa de UMA sessão do começo ao fim (upload + serviço,
// serviço + download). Se a sessão em cache estiver expirada ("Não autorizado",
// página de login, servlet sem confirmação), abre outra e refaz o fluxo inteiro
// uma vez. Seguro: com sessão expirada o Sankhya não executou nada.
// grava: serviço de gravação chamado no fluxo; com ele, só refaz com prova de que a sessão foi recusada.
async function comSessaoFixa(fluxo, { grava = null } = {}) {
    let session = await getSession();
    for (let tentativa = 0; ; tentativa++) {
        try {
            const r = await fluxo(session);
            const data = r?.data ?? r;
            if (tentativa === 0 && (grava ? sessaoRecusada(data, grava) : looksLikeSessionExpired(data))) { session = await getSession(true); continue; }
            if (tentativa === 0 && grava && sessaoDuvidosa(data)) await getSession(true).catch(() => {});
            return r;
        } catch (e) {
            if (e instanceof GravacaoSemResposta) {
                const { response, data } = e.cause ?? {};
                if ([401, 403].includes(response?.status) || sessaoDuvidosa(data)) await getSession(true).catch(() => {});
                throw e;
            }
            const expirou = /não confirmou o upload|sess(ã|a)o/i.test(e.message) || e.response?.status === 401 || e.response?.status === 403;
            if (tentativa === 0 && expirou) { session = await getSession(true); continue; }
            throw e;
        }
    }
}

// Baixa um arquivo que o próprio Sankhya guardou na sessão (ex.: ZIP do
// exportarEntidade), pelo mesmo visualizador que a tela usa.
async function downloadSessionFile(chaveArquivo, session) {
    // Sem download=S o servlet devolve a página HTML do visualizador, não o arquivo.
    const url = `${BASE_URL}/mge/visualizadorArquivos.mge?hidemail=S&download=S&chaveArquivo=${encodeURIComponent(chaveArquivo)}`;
    const r = await axios.get(url, {
        headers: { "Cookie": `JSESSIONID=${session}` },
        responseType: "arraybuffer", timeout: HTTP_TIMEOUT_MS, maxRedirects: 0
    });
    return Buffer.from(r.data);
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

export {
    callJson,
    callXml,
    callXmlInSession,
    comSessaoFixa,
    downloadSessionFile,
    uploadFileToSessionKey,
    saveJarInSession,
    textResult,
    jsonResult,
    errorResult,
    buildSaveRecordInner,
    buildRemoveRecordInner,
    buildLoadRecordsInner,
    wrapServiceRequest,
    runGuardedWrite
};
