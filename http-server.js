// ───────────────────────── MCP HTTP Gateway (Caminho B) ─────────────────────────
// Expõe o sankhya_mcp via HTTPS (Streamable HTTP) para agentes remotos.
// Autenticação só pelo portal: Bearer com token de agente (smcp_) ou access
// token OAuth (smcpoauth_). Sem ?profile a sessão é multi-cliente
// (sankhya_selecionar_cliente); com ?profile=<clientId> fica presa ao cliente.
//
// Arquitetura: este processo NÃO reimplementa a lógica de negócio nem toca
// em core/config.js diretamente (que resolve credenciais via binding de
// módulo fixada na inicialização do processo — um processo = um cliente).
// Em vez disso, cada sessão HTTP spawna/reusa um processo filho
// `node index.js` com SANKHYA_TARGET correto como variável de ambiente, e
// conversa com ele via StdioClientTransport do próprio MCP SDK, repassando
// (proxy transparente) as chamadas JSON-RPC para o StreamableHTTPServerTransport
// do lado do cliente remoto. Zero duplicação de lógica, zero risco de misturar
// credenciais entre clientes — cada cliente roda isolado no seu processo.
import "dotenv/config";
import express from "express";
import { randomUUID } from "node:crypto";
import { upstreamFingerprint } from "./core/upstream-fingerprint.js";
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
import { portalAuth, attachProtectedResourceMetadata, rejectUnauthorized } from "./transports/auth.js";
import {
    portalConfigured,
    resolveViaOAuth,
    resolveViaPortalClient,
    myClientsVia,
    checkIdentity,
    callPortalInternal,
} from './core/portal-resolve.js';
import {
    createClientRouter,
    routingToolDefs,
    injectClienteArg,
    isRoutingTool,
    ROUTING_TOOLS, cadastroMudou,
} from './core/client-router.js';
import { READ_TOOLS } from './core/tool-policy.js';
import { callOptionsFor } from './core/tool-timeouts.js';
import { chamarFilho } from './core/gravacao-sem-resposta.js';
import { compileAllowed, checkChannel } from './core/channel-guard.js';
import { checkPerm } from './core/perm-guard.js';
import { criarIdentidadeGateway, RECUSA_WHATSAPP_GATEWAY, textoIntegracao } from './core/gateway-identity.js';
import { criarVinculo, textoComLink } from './core/erp-vinculo.js';
const vinculoErp = criarVinculo();
import { criarFontePermissoes, linhasDaConsulta } from './core/sankhya-perm-source.js';
import { criarFonteCertificacao } from './core/central-certificacao-source.js';
import { observarCentral, observavel } from './core/central-certificacao-observar.js';
import { criarFonteCadeia } from './core/central-cadeia-source.js';
import { aplicarCentral, avisoFiltro, filtravel } from './core/central-aplicar.js';

// Dados de permissão por cliente, compartilhados entre as sessões (o cache vive na fonte:
// dicionário 10 min, usuário e TDDPER 60 s). A consulta usa o upstream da sessão que pediu.
const PERM_SOURCES = new Map();
function permSourceFor(clientId, callQuery) {
    let e = PERM_SOURCES.get(clientId);
    if (!e) { e = { call: callQuery }; e.fonte = criarFontePermissoes((sql) => e.call(sql)); PERM_SOURCES.set(clientId, e); }
    e.call = callQuery;
    return e.fonte;
}
// Regras da Central de Certificações e cadeia de tabelas por empresa (observar ou aplicar), com cache.
const CERT_SOURCES = new Map();
function certSourceFor(clientId, callQuery, banco = null) {
    let e = CERT_SOURCES.get(clientId);
    if (!e) {
        e = { call: callQuery };
        e.sel = async (sql) => linhasDaConsulta(await e.call(sql));
        e.fonte = criarFonteCertificacao(e.sel);
        e.cadeia = criarFonteCadeia(e.sel, { banco: banco || null });
        CERT_SOURCES.set(clientId, e);
    }
    e.call = callQuery;
    return e;
}
// O que a Central fez em cada chamada (vai para a auditoria), pelo objeto da requisição.
const CENTRAL_DA_CHAMADA = new WeakMap();
import { detalheDoErro, medirDepois, soComRegistro } from './core/lgpd-registro.js';
import { comProtecao } from './core/protecao-dados.js'; import { escondeDaPessoa, ligarPermissao } from './core/permissao-dados.js';
import { baseDoGateway, criarArquivos } from './core/arquivos.js';
import { ajudaEnabled, ajudaToolDefs, isAjudaTool, callAjuda } from './core/ajuda-proxy.js';
import { memoryToolDefs, isMemoryTool, handleMemoryCall } from './core/memory-tools.js';
import { memoryBriefingBlock } from './core/memory-briefing.js';
import { glossarioBlock } from './core/glossario.js';
import { receitaToolDefs, isReceitaTool, handleReceitaCall, receitasBlock } from './core/receitas.js';
import { conversaToolDefs, isConversaTool, handleConversaCall } from './core/conversas.js';
import { fireCapture, fireSessionEndAll } from './core/memory-capture.js';
import { compileBlocked, checkBlocked, entityTableLookup } from './core/table-guard.js';
import {
    createJarUploadStore,
    prepareToolDef,
    withUploadIdArg,
    prepareText,
    publicBaseFor,
    uploadUrl,
    PREPARE_TOOL,
    UPLOAD_TOOL,
    UPLOAD_PATH,
} from './core/jar-upload.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_JS = path.join(__dirname, "index.js");

const PORT = Number(process.env.SANKHYA_HTTP_PORT || 3107);
const HOST = process.env.SANKHYA_HTTP_HOST || "127.0.0.1";
const SESSION_IDLE_TIMEOUT_MS = Number(process.env.SANKHYA_HTTP_SESSION_IDLE_MS || 30 * 60 * 1000);

if (!portalConfigured()) {
    console.error("[FATAL] PORTAL_URL e PORTAL_INTERNAL_KEY são obrigatórios: o gateway HTTP autentica só pelo portal.");
    process.exit(1);
}

// Pool de clientes MCP "upstream": 1 processo filho index.js por agentAccess.key
// (cliente + leitura/escrita + tipo de API + banco), reaproveitado entre sessões.
// Usuário de integração de cada cliente no modo API Gateway (#142).
const identidadeGateway = criarIdentidadeGateway();
const upstreamPool = new Map(); // key: agentAccess.key -> { client, transport, fingerprint }

// O cadastro do cliente muda sem trocar a chave do pool: o admin edita usuário,
// senha, URL ou ativador no portal, e o REGISTER grava os nós descobertos. O
// filho lê tudo isso da env só na partida, então uma impressão diferente da
// conexão troca o filho (ver core/upstream-fingerprint.js).
function retireUpstream(name) {
    // O filho antigo não é encerrado: sessões abertas guardam a referência a ele
    // e continuariam chamando um processo fechado. Sai do pool (sessões novas
    // usam o filho novo) e termina no próximo reinício do gateway. Troca rara:
    // só quando o cadastro do cliente muda.
    console.error(`[gateway] upstream substituído (cadastro do cliente mudou): ${name}`);
}

async function getUpstreamClient(agentAccess) {
    const key = agentAccess.key;
    const fingerprint = upstreamFingerprint(agentAccess.env);
    const pooled = upstreamPool.get(key);
    if (pooled && pooled.fingerprint === fingerprint) return pooled;

    // agentAccess.env sobrescreve tudo que identifica o cliente (URL, usuário,
    // senha, banco, escrita); nada de credencial do processo do gateway vaza.
    const childEnv = { ...process.env, SANKHYA_PROFILE: '', ...agentAccess.env };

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

    const entry = { client, transport, fingerprint };
    upstreamPool.set(key, entry);
    if (pooled) retireUpstream(agentAccess.name);
    console.error(`[gateway] upstream iniciado: ${agentAccess.name}`);
    return entry;
}

// ───────────────────────── Express app ─────────────────────────
const app = express();

// Upload de JAR por link de uso único (ver core/jar-upload.js). Registrado
// antes do parser JSON: o corpo são os bytes crus do arquivo. O segredo do
// link é a autorização; ele só existe para a sessão MCP que o preparou.
const jarUploads = createJarUploadStore();
setInterval(() => jarUploads.sweep(), 60 * 1000).unref();

function handleJarUpload(req, res) {
    const begun = jarUploads.beginReceive(req.params.secret);
    if (!begun.slot) return res.status(begun.status).json(begun.body);
    const slot = begun.slot;
    const tooLarge = () => res.status(413).set('Connection', 'close').json({ erro: 'arquivo_grande',
        mensagem: `JAR acima de ${MAX_JAR_BYTES} bytes. Link consumido; nada foi guardado.` });
    if (Number(req.headers['content-length']) > MAX_JAR_BYTES) {
        jarUploads.abortReceive(slot);
        req.resume();
        return tooLarge();
    }
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
        if (done) return;
        size += chunk.length;
        if (size > MAX_JAR_BYTES) {
            done = true;
            chunks.length = 0;
            jarUploads.abortReceive(slot);
            tooLarge();
            return;
        }
        chunks.push(chunk);
    });
    req.on('end', () => {
        if (done) return;
        done = true;
        const r = jarUploads.finishReceive(slot, Buffer.concat(chunks));
        console.error(`[gateway] upload de JAR ${slot.uploadId} (${slot.clientName}, módulo ${slot.codModulo}): HTTP ${r.status}, ${size} bytes`);
        res.status(r.status).json(r.body);
    });
    req.on('error', () => { if (!done) { done = true; jarUploads.abortReceive(slot); } });
    req.on('close', () => { if (!done) { done = true; jarUploads.abortReceive(slot); } });
}
app.put(`${UPLOAD_PATH}/:secret`, handleJarUpload);
app.post(`${UPLOAD_PATH}/:secret`, handleJarUpload);

app.use(express.json({ limit: HTTP_BODY_LIMIT }));
app.use((error, _req, res, next) => {
    if (error.type !== "entity.too.large") return next(error);
    res.status(413).json({ jsonrpc: "2.0", id: null, error: {
        code: -32000, message: BODY_LIMIT_ALERT,
        data: { codigo: "HTTP_BODY_TOO_LARGE", limiteJarBytes: MAX_JAR_BYTES, recebidaPeloHandler: false }
    } });
});

// Arquivos devolvidos pelas ferramentas (DANFE, XML, boleto): link de uso temporário. Quem tem o
// link baixa (id aleatório de 32 letras); some depois de 30 minutos. Ver core/arquivos.js.
const arquivos = criarArquivos();
app.get("/arquivos/:id", (req, res) => {
    const a = arquivos.obter(req.params.id);
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    if (!a) return res.status(404).type("text/plain").send("Link vencido ou inexistente.");
    res.set("Content-Type", a.tipo);
    res.set("Content-Disposition", `attachment; filename="${a.nome}"`);
    res.send(a.dados);
});

app.get("/health", (_req, res) => {
    res.json({
        status: "ok",
        service: "sankhya-mcp-http-gateway",
        // Só contagens: os IDs de cliente não saem daqui (a rota é pública via Caddy).
        sessoes: sessions.size,
        processos: upstreamPool.size,
    });
});

attachProtectedResourceMetadata(app);

const auth = portalAuth();

// Map<sessionId, { server, transport, identityHash, lastActivityAt }>
// A sessão fica presa ao token que a abriu: outro token não a reutiliza.
const sessions = new Map();

/** De quanto em quanto tempo uma sessão aberta reconfere a credencial no portal. */
const IDENTITY_RECHECK_MS = Number(process.env.IDENTITY_RECHECK_MS ?? 3_000);
/** Com confirmação de rede pendente, reconfere a cada chamada (no máximo a cada 3 s). */
const STEP_UP_RECHECK_MS = Number(process.env.STEP_UP_RECHECK_MS ?? 3_000);

/**
 * IP público de quem chamou. O gateway só é alcançado pelo Caddy do host (porta ligada
 * em 127.0.0.1), que troca o X-Forwarded-For vindo de fora pelo IP real; sem o cabeçalho
 * a chamada veio da rede interna (ex.: assistente do WhatsApp) e não tem "rede nova".
 */
function clientIpOf(req) {
    const fwd = String(req.header("x-forwarded-for") || "").split(",")[0].trim();
    return fwd || null;
}

const fromOf = (req) => ({ clientIp: clientIpOf(req), userAgent: String(req.header("user-agent") || "").slice(0, 400) || undefined });
const credOf = (identity) => identity.kind === 'oauth' ? { oauthToken: identity.token } : { agentToken: identity.token };

function stepUpText(stepUp) {
    const until = stepUp.expiresAt ? new Date(stepUp.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '';
    return `ACESSO DE UMA REDE NOVA (${stepUp.network}). Por segurança, o dono deste token precisa confirmar no portal antes de continuar: ${stepUp.confirmUrl}` +
        (until ? ` (o link vale até ${until}).` : '.') +
        ' Mostre este link ao usuário e peça para abrir, entrar e confirmar; depois, repita a chamada. Não tente contornar.';
}

async function sessionFor(req, res) {
    const sessionId = req.header("mcp-session-id");
    if (!sessionId) {
        res.status(400).type("application/json").json({ error: "bad_request", message: "Header Mcp-Session-Id ausente." });
        return null;
    }
    const entry = sessions.get(sessionId);
    if (!entry || entry.identityHash !== req.identity.hash) {
        res.status(404).type("application/json").json({ error: "session_not_found", message: "Sessão expirada ou desconhecida." });
        return null;
    }
    // Token revogado, expirado ou sessão de login vencida derruba a sessão aberta: o
    // conector OAuth renova/refaz o login a partir do 401. Rede nova pendente
    // reconfere a cada chamada até o dono confirmar.
    const every = entry.ctx?.stepUp ? STEP_UP_RECHECK_MS : IDENTITY_RECHECK_MS;
    // o prazo conta do pedido: a resposta pode demorar, e o acesso pode ser retirado nesse meio-tempo
    const pedidoEm = Date.now();
    if (pedidoEm - (entry.checkedAt || 0) >= every) {
        // Reconfere também a empresa ativa: concessão removida, cliente inativo ou escrita
        // rebaixada para leitura derrubam a sessão aberta.
        const live = entry.ctx ? { clientId: entry.ctx.currentClientId?.(), access: entry.ctx.currentAccess?.() } : {};
        const permissao = entry.ctx?.conferirPermissao?.(); const r = await checkIdentity({ ...credOf(req.identity), ...fromOf(req), ...live });
        if (r.verdict === 'revoked') {
            sessions.delete(sessionId);
            entry.transport.close().catch(() => {});
            rejectUnauthorized(res, "A credencial ou o acesso desta sessão foi revogado ou mudou. Conecte de novo.");
            return null;
        }
        if (r.verdict === 'unknown') permissao?.(null); // portal fora do ar: esconde até ele responder
        if (r.verdict === 'ok') {
            entry.checkedAt = pedidoEm;
            if (entry.ctx) { entry.ctx.stepUp = r.stepUp; permissao?.(r.permissaoDados); }
        }
    }
    entry.lastActivityAt = Date.now();
    return { sessionId, entry };
}

// Recusas das travas do gateway (marcadas para a auditoria distinguir de erro do ERP).
const REFUSALS = new WeakMap(); // recusa -> texto da auditoria (sem a lista de empresas)
function refuse(text, resumo = text) {
    const r = { isError: true, content: [{ type: 'text', text }] };
    REFUSALS.set(r, resumo);
    return r;
}

/** Relatório: marca da empresa e aviso de filtro entram aqui, depois das travas; o que vier de fora em _marca é descartado. */
function comMarca(name, args, acesso, central) {
    if (name !== 'mge_relatorio_gerar') return args;
    const { _marca, ...resto } = args ?? {};
    return { ...resto, _marca: { ...(acesso?.marca ?? {}), restrito: Boolean(central?.filtrou?.length) } };
}
const comAviso = (result, central) => (central?.filtrou?.length ? { ...result, content: [...(result.content ?? []), { type: 'text', text: avisoFiltro(central.filtrou) }] } : result);

/** Linhas devolvidas por uma consulta (melhor esforço; null se não der para saber). */
export function countRows(result) {
    try {
        const t = result?.content?.find((c) => c.type === 'text')?.text;
        if (!t || t.length > 5_000_000) return null;
        const j = JSON.parse(t);
        const rows = j?.responseBody?.rows ?? j?.rows ?? j?.registros ?? j?.records ?? (Array.isArray(j) ? j : null);
        return Array.isArray(rows) ? rows.length : null;
    } catch {
        return null;
    }
}

async function auditedCall(ctx, request, handle) {
    const t0 = Date.now(); const empresa0 = ctx.currentClientId?.(); const recursos = ctx.currentFeatures?.();
    const name = String(request.params?.name || '');
    const { cliente: _eco, ...rawArgs } = request.params?.arguments || {};
    // relatórios salvos: a auditoria por chamada leva só o resumo (o conteúdo fica no portal)
    // histórico de conversas: só o tamanho da busca (o texto pode citar o que a pessoa conversou)
    const args = name.startsWith('sankhya_receita')
        ? { ...(rawArgs.id ? { id: String(rawArgs.id).slice(0, 60) } : {}), ...(rawArgs.escopo ? { escopo: String(rawArgs.escopo).slice(0, 10) } : {}), ...(Array.isArray(rawArgs.passos) ? { passos: rawArgs.passos.length } : {}) }
        : isConversaTool(name) ? { q: String(rawArgs.q ?? '').length }
        : rawArgs;
    const send = async (outcome, detail, result) => {
        const { kind, token } = ctx.identity || {};
        if (!token) return false;
        const ms = Date.now() - t0;
        const clientId = ctx.currentClientId?.() || undefined;
        // Central de Certificações em observação: a resposta já saiu; aqui só completa a auditoria.
        const observada = CENTRAL_DA_CHAMADA.get(request) ?? (outcome === 'ok' ? ctx.observarCentral?.(name, args) : outcome === 'recusa' ? ctx.observarLiberacao?.(name, args) : null);
        const integracao = await Promise.resolve(ctx.integracao?.()).catch(() => null);
        const certificacao = await observada; const medida = await medirDepois(empresa0 === ctx.currentClientId?.() && recursos, result, args);
        // Dados pessoais (docs/lgpd.md): conta depois de a resposta sair; se a empresa mudou no meio, não conta.
        return callPortalInternal('/internal/tool-call', {
            ...(kind === 'oauth' ? { oauthToken: token } : { agentToken: token }),
            clientId: medida.dadosPessoais?.liberado ? empresa0 : clientId,
            // modo API Gateway: usuário do Sankhya que executou a chamada
            ...(integracao ? { integracaoCodUsu: integracao.codUsu } : {}),
            ...(certificacao ? { certificacao } : {}), ...medida,
            tool: name.slice(0, 80),
            outcome,
            detail: detail ? String(detail).slice(0, 400) : undefined,
            args,
            rows: result ? (countRows(result) ?? undefined) : undefined,
            ms,
            sessionId: ctx.uploadOwner,
        }).then(async (r) => { await r.text(); return r.ok === true; }).catch(() => false); // só a resposta com dado liberado depende do registro
    };
    try {
        const result = await handle(request);
        if (REFUSALS.has(result)) send('recusa', REFUSALS.get(result), null);
        else if (result?.isError) return await soComRegistro(result, send('erro', detalheDoErro(result), result));
        else return await soComRegistro(result, send('ok', null, result));
        return result;
    } catch (e) {
        send('erro', e?.message || String(e), null);
        throw e;
    }
}

function textResult(text, isError = false) {
    return isError
        ? { isError: true, content: [{ type: 'text', text }] }
        : { content: [{ type: 'text', text }] };
}

// ctx: { mode:'single', agentAccess } | { mode:'multi', router }
async function buildMcpServerFor(ctx) {
    ctx.uploadOwner = randomUUID(); // slots de upload pertencem a esta sessão
    let instructions;
    if (ctx.mode === 'multi') {
        // O toolset é idêntico por cliente: um filho de catálogo basta p/ metadados.
        const cat = await ctx.router.catalogChild();
        const base = cat?.getInstructions?.() || '';
        instructions =
            'ROTEAMENTO MULTI-CLIENTE: antes de operar, escolha o cliente-alvo. ' +
            'Use sankhya_listar_clientes para ver os clientes liberados e sankhya_selecionar_cliente para ativar um. ' +
            'Toda ESCRITA exige o argumento "cliente" igual ao cliente selecionado — se divergir, a gravação é bloqueada. ' +
            'Confirme o ambiente (PRODUÇÃO x homologação) antes de gravar.\n\n' +
            base;
    } else {
        const { client } = await getUpstreamClient(ctx.agentAccess);
        ctx._upstream = client;
        instructions = client.getInstructions?.();
    }

    // Recursos opt-in liberados por empresa (base de conhecimento, memória).
    // Avaliado POR CHAMADA: no single vem do agentAccess resolvido; no multi,
    // do cliente ativo (muda a cada sankhya_selecionar_cliente). As fases P1
    // (ajuda) e P2 (memória) consultam ctx.currentFeatures() nos handlers
    // ListTools/CallTool para montar e fazer o gate das ferramentas.
    // null = nada liberado (default). Threading-only nesta fase (P0).
    ctx.currentFeatures = () =>
        ctx.mode === 'multi'
            ? (ctx.router.activeFeatures?.() ?? null)
            : (ctx.agentAccess?.features ?? null);

    // clientId (empresa) ativo, por chamada. Single: o SANKHYA_PROFILE do perfil
    // resolvido. Multi: o cliente selecionado (null se nenhum). As tools de
    // memória (P2) passam este clientId ao portal junto da identidade.
    ctx.currentClientId = () =>
        ctx.mode === 'multi'
            ? (ctx.router.activeClientId?.() ?? null)
            : (ctx.agentAccess?.env?.SANKHYA_PROFILE ?? null);
    // Acesso com que a sessão opera no cliente ativo ('read' | 'write' | null).
    ctx.currentAccess = () =>
        ctx.mode === 'multi'
            ? (ctx.router.activeAccess?.() ?? null)
            : (ctx.agentAccess?.access ?? null);

    // Tabelas protegidas desta credencial no cliente ativo (ex.: token do WhatsApp).
    // null = sem restrição. Vem do resolve do portal (ResolveResult.blockedTables).
    ctx.currentBlocked = () => compileBlocked(
        ctx.mode === 'multi'
            ? (ctx.router.activeBlockedTables?.() ?? null)
            : (ctx.agentAccess?.blockedTables ?? null));
    // Canal WhatsApp: lista de ferramentas e máscara LGPD da credencial (null/false = normal).
    ctx.currentAllowed = () => compileAllowed(
        ctx.mode === 'multi' ? (ctx.router.allowedTools?.() ?? null) : (ctx.agentAccess?.allowedTools ?? null));
    ligarPermissao(ctx); ctx.maskOn = () => (ctx.mode === 'multi'
        ? ctx.router.activeMaskPersonalData?.() === true
        : ctx.agentAccess?.maskPersonalData === true || Array.isArray(ctx.agentAccess?.allowedTools));
    // Recusa a chamada se citar tabela protegida (texto ou entidade do crud).
    ctx.guardTables = async (name, args, upstream) => {
        const compiled = ctx.currentBlocked();
        if (!compiled) return null;
        ctx._entityLookup ??= new Map();
        const key = ctx.currentClientId() ?? '-';
        if (!ctx._entityLookup.has(key)) {
            ctx._entityLookup.set(key, entityTableLookup((sql) => upstream.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } })));
        }
        return checkBlocked(name, args, compiled, { tableOfEntity: ctx._entityLookup.get(key) });
    };

    // Trava de permissões do Sankhya (WhatsApp e MCP normal): {codUsu, canal} ou null = não aplica.
    // Com lista de ferramentas do canal, aplica mesmo sem a marca do portal (fecha por padrão).
    ctx.currentErpPerm = () => {
        if (ctx.mode === 'multi') return ctx.router.activeErpPermissions?.() ?? null;
        const a = ctx.agentAccess;
        const whatsapp = Array.isArray(a?.allowedTools);
        const on = a?.erpPermissions === true || whatsapp;
        return on ? { codUsu: Number.isInteger(a?.erpCodUsu) ? a.erpCodUsu : null, canal: whatsapp ? 'whatsapp' : 'mcp' } : null;
    };
    // Recusa a leitura se o usuário do Sankhya da pessoa não tiver "Consultar" numa tela da tabela.
    // Modo API Gateway: usuário de integração do cliente ativo; null nos outros modos.
    const acessoAtivo = () => (ctx.mode === 'multi' ? ctx.router.activeAgentAccess?.() : ctx.agentAccess) ?? null;
    ctx.integracao = () => identidadeGateway(acessoAtivo(), ctx.mode === 'multi' ? ctx.router.activeUpstream() : ctx._upstream);
    const modoCentral = () => ctx.currentFeatures()?.security?.centralCertificacao ?? 'desligada';
    const fonteCentral = (upstream) => certSourceFor(ctx.currentClientId() ?? '-', (sql) => upstream.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } }), acessoAtivo()?.profile?.databaseType);
    const codUsuCentral = async () => {
        const a = acessoAtivo();
        if (a?.profile?.apiType === 'gateway') return (await ctx.integracao())?.codUsu ?? null;
        const c = ctx.currentErpPerm()?.codUsu ?? a?.erpCodUsu;
        return Number.isInteger(c) ? c : null;
    };
    // Central de Certificações em Aplicar: null = segue como está; {recusa} ou {args, filtrou}.
    ctx.filtrarCentral = async (request, name, args, upstream) => {
        if (modoCentral() !== 'aplicar' || !filtravel(name)) return null;
        const t0 = Date.now();
        const e = fonteCentral(upstream);
        const tabelaDaEntidade = permSourceFor(ctx.currentClientId() ?? '-', e.call).tabelaDaEntidade;
        let codUsu = await codUsuCentral().catch(() => null);
        // com a trava de telas desligada ninguém pediu a confirmação do usuário Sankhya ainda: pede aqui
        if (codUsu === null && !ctx.currentErpPerm() && acessoAtivo()?.profile?.apiType !== 'gateway') {
            const v = await vinculoErp(ctx.identity, ctx.currentClientId());
            if (Number.isInteger(v?.codUsu)) { codUsu = v.codUsu; ctx.setErpCodUsu(codUsu); }
            else if (v?.url) { CENTRAL_DA_CHAMADA.set(request, Promise.resolve({ status: 'recusada' })); return { recusa: textoComLink(v) }; }
        }
        const r = await aplicarCentral({ name, args, codUsu, certificacao: e.fonte, cadeia: e.cadeia, tabelaDaEntidade, sel: e.sel });
        const base = { ...(Number.isInteger(codUsu) ? { codUsu } : {}), ms: Date.now() - t0 };
        CENTRAL_DA_CHAMADA.set(request, Promise.resolve(!r ? { status: 'sem-regra', ...base } : r.recusa ? { status: 'recusada', ...base } : { status: 'filtrada', ...base, tabelas: r.filtrou }));
        return r;
    };
    ctx.guardPerm = async (name, args, upstream) => {
        const perm = ctx.currentErpPerm();
        if (!perm) return null;
        ctx._permSource ??= new Map();
        const key = ctx.currentClientId() ?? '-';
        if (!ctx._permSource.has(key)) {
            ctx._permSource.set(key, permSourceFor(key, (sql) => upstream.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } })));
        }
        const fonte = ctx._permSource.get(key);
        const canal = perm.canal ?? 'whatsapp';
        // com a Central em Aplicar, filha, neta e cruzamento sem tela herdam o acesso das donas
        const heranca = modoCentral() === 'aplicar' ? fonteCentral(upstream).cadeia.donosQueAbrem : null;
        if (acessoAtivo()?.profile?.apiType === 'gateway') {
            // Quem age é o usuário de integração, e valem as telas dele. No WhatsApp, onde a regra é
            // o acesso da própria pessoa, isso ampliaria o que ela vê: recusa.
            if (canal === 'whatsapp') return (await checkPerm(name, args, { codUsu: null, canal, fonte, heranca })) && RECUSA_WHATSAPP_GATEWAY;
            const id = await ctx.integracao();
            return textoIntegracao(await checkPerm(name, args, { codUsu: id?.codUsu ?? null, canal, fonte, heranca }), id);
        }
        const negado = await checkPerm(name, args, { codUsu: perm.codUsu, canal, fonte, heranca });
        // MCP normal sem vínculo: o portal diz se a pessoa já confirmou (segue sem reconectar)
        // ou devolve o link de confirmação, que vai na própria recusa.
        if (!negado || canal !== 'mcp' || Number.isInteger(perm.codUsu)) return negado;
        const v = await vinculoErp(ctx.identity, ctx.currentClientId());
        if (v?.codUsu !== undefined) {
            ctx.setErpCodUsu(v.codUsu);
            return checkPerm(name, args, { codUsu: v.codUsu, canal, fonte, heranca });
        }
        return v?.url ? textoComLink(v) : negado;
    };
    // Observação da Central de Certificações (features.security.centralCertificacao = 'observar'):
    // promessa com o resumo para a auditoria, ou null. A empresa e o processo ativos são lidos já na
    // chamada, antes de qualquer espera: a pessoa pode trocar de empresa em seguida.
    ctx.observarCentral = (name, args) => {
        try {
            if (!observavel(name) || ctx.currentFeatures()?.security?.centralCertificacao !== 'observar') return null;
            const key = ctx.currentClientId();
            const upstream = ctx.mode === 'multi' ? ctx.router.activeUpstream() : ctx._upstream;
            if (!key || !upstream) return null;
            const consulta = (sql) => upstream.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } });
            const codUsu = codUsuCentral().catch(() => null); // vale também com a trava de telas desligada
            return observarCentral({ name, args, codUsu: () => codUsu, fonte: certSourceFor(key, consulta, acessoAtivo()?.profile?.databaseType).fonte,
                tabelaDaEntidade: (e) => permSourceFor(key, consulta).tabelaDaEntidade(e) });
        } catch { return null; }
    };
    // Observação: esta leitura foi recusada pela trava de telas; a herança das donas a liberaria?
    ctx.observarLiberacao = (name, args) => {
        try {
            if (!observavel(name) || modoCentral() !== 'observar') return null;
            const upstream = ctx.mode === 'multi' ? ctx.router.activeUpstream() : ctx._upstream;
            const perm = ctx.currentErpPerm();
            if (!upstream || !perm || !ctx.currentClientId()) return null;
            const e = fonteCentral(upstream);
            const fonte = permSourceFor(ctx.currentClientId(), e.call);
            const quem = codUsuCentral();
            const conferir = async () => {
                const codUsu = await quem;
                if (!Number.isInteger(codUsu)) return null;
                const o = { codUsu, canal: perm.canal ?? 'whatsapp', fonte };
                // recusa de outra trava (tabela protegida, canal) não é da herança
                if (!(await checkPerm(name, args, o)) || await checkPerm(name, args, { ...o, heranca: e.cadeia.donosQueAbrem })) return null;
                return { status: 'liberaria', codUsu };
            };
            let timer;
            return Promise.race([conferir(), new Promise((ok) => { timer = setTimeout(() => ok(null), 5000); })]).catch(() => null).finally(() => clearTimeout(timer));
        } catch { return null; }
    };
    ctx.setErpCodUsu = (codUsu) => {
        if (ctx.mode === 'multi') ctx.router.setActiveErpCodUsu?.(codUsu);
        else if (ctx.agentAccess) ctx.agentAccess.erpCodUsu = codUsu;
    };

    // P3: no single (cliente fixo), anexa o briefing às instructions da sessão.
    // No multi, o cliente ainda não foi escolhido na abertura — o briefing é
    // anexado à resposta do sankhya_selecionar_cliente (ver CallTool).
    // Glossário da empresa (definições de negócio do admin): mesmo lugar do briefing.
    ctx.currentGlossario = () =>
        ctx.mode === 'multi'
            ? (ctx.router.activeGlossario?.() ?? [])
            : (ctx.agentAccess?.glossario ?? []);
    // Relatórios salvos (core/receitas.js): lista curta junto do glossário; '' sem receitas.
    if (ctx.mode !== 'multi') {
        instructions = (instructions || '') + glossarioBlock(ctx.currentGlossario())
            + await receitasBlock(ctx.identity, ctx.currentClientId())
            + await memoryBriefingBlock(ctx, ctx.currentClientId());
    }

    const label = ctx.mode === 'multi' ? 'multi' : 'single';
    const server = new Server(
        { name: `sankhya_mcp_http_${label}`, version: "1.0.0" },
        // Repassa as instructions do servidor stdio: é o texto que o cliente põe no prompt do agente.
        { capabilities: { tools: {}, resources: {} }, instructions }
    );

    const metaChild = async () =>
        ctx.mode === 'multi' ? ctx.router.catalogChild() : ctx._upstream;

    server.setRequestHandler(ListResourcesRequestSchema, async (request) => {
        const u = await metaChild();
        return u ? u.listResources(request.params) : { resources: [] };
    });
    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
        const u = await metaChild();
        return u ? u.readResource(request.params) : { contents: [] };
    });

    server.setRequestHandler(ListToolsRequestSchema, async () => {
        const withUpload = (list) => {
            const tools = list.map(withUploadIdArg);
            return tools.some((def) => def.name === UPLOAD_TOOL) ? [prepareToolDef(), ...tools] : tools;
        };
        // Base de conhecimento (sankhya-ajuda): P1. Agregada como ferramentas de
        // roteamento (independem de cliente/sessão ERP). best-effort: ajudaToolDefs
        // nunca lança (ajuda fora do ar => []). Gate POR EMPRESA via features.
        // Single: cliente fixo => gate pelo flag resolvido. Multi: o cliente ativo
        // só é conhecido por chamada, então LISTA quando o infra está ligado e o
        // CallTool faz o gate por empresa (conteúdo é a ajuda pública do Sankhya).
        const ajudaDefs = async (gated) => (ajudaEnabled() && gated ? await ajudaToolDefs() : []);
        // Memória (P2): tools agregadas, independem do filho ERP (carregam a
        // identidade + clientId via portal). Gate POR EMPRESA via features.memory.
        // Single: gate pelo flag do cliente fixo. Multi: lista (o CallTool exige
        // cliente ativo com a feature). Defs são estáticas (sem rede).
        const memoriaDefs = (gated) => (gated ? memoryToolDefs() : []);
        // Canal WhatsApp: a IA só enxerga as ferramentas que o gateway aceita.
        const onlyAllowed = (list) => {
            const allowed = ctx.currentAllowed();
            return allowed ? list.filter((def) => allowed.has(def.name) && !(def.name === 'mge_relatorio_gerar' && ctx.currentFeatures()?.whatsapp?.graficos !== true)) : list;
        };
        if (ctx.mode !== 'multi') {
            const listed = await ctx._upstream.listTools();
            const memOn = ctx.currentFeatures()?.memory?.enabled;
            // histórico de conversas: só no canal WhatsApp (a lista do canal o inclui)
            const extra = [...(await ajudaDefs(ctx.currentFeatures()?.knowledgeBase?.enabled)), ...memoriaDefs(memOn), ...receitaToolDefs(),
                ...conversaToolDefs(ctx.currentAllowed())];
            return { ...listed, tools: onlyAllowed([...withUpload(listed.tools), ...extra]) };
        }
        const cat = await ctx.router.catalogChild();
        const base = cat ? withUpload((await cat.listTools()).tools) : [];
        // Ferramentas de escrita ganham o arg `cliente` (eco do alvo); leitura, não.
        const tools = base.map((def) => (READ_TOOLS.has(def.name) ? def : injectClienteArg(def)));
        const extra = [...(await ajudaDefs(true)), ...memoriaDefs(true), ...receitaToolDefs(), ...conversaToolDefs(ctx.currentAllowed())];
        return { tools: onlyAllowed([...routingToolDefs(), ...tools, ...extra]) };
    });

    // loginBlocked só faz sentido no single (1 credencial). No multi, cada
    // cliente tem seu filho; anotamos o contexto por chamada.
    let loginBlocked;

    // Link de uso único e troca uploadId → bytes. `upstream` é o filho do
    // cliente ativo; `clientKey` identifica cliente + acesso.
    async function handleUpload(name, args, upstream, clientKey, clientName) {
        if (name === PREPARE_TOOL) {
            const { tools } = await upstream.listTools();
            if (!tools.some((t) => t.name === UPLOAD_TOOL)) {
                return textResult('ALERTA_UPLOAD_JAR: este acesso não permite gravar JAR (somente leitura). Nenhum link preparado.', true);
            }
            const r = jarUploads.prepare({ ...args, owner: ctx.uploadOwner, clientKey, clientName });
            if (!r.ok) return textResult(r.text, true);
            return textResult(prepareText({ uploadId: r.uploadId, url: uploadUrl(ctx.publicBase, r.secret),
                expiresAt: r.expiresAt, nomeArquivo: args.nomeArquivo, clientName }));
        }
        const r = jarUploads.resolveArgs(args, { owner: ctx.uploadOwner, clientKey });
        if (!r.ok) return textResult(r.text, true);
        try {
            return await chamarFilho(upstream, { name, arguments: r.args }, { timeout: 300000 });
        } finally {
            if (r.args.confirm === true) jarUploads.consume(args.uploadId);
        }
    }
    const isUploadCall = (name, args) => name === PREPARE_TOOL || (name === UPLOAD_TOOL && args.uploadId !== undefined);

    const handleCall = async (request) => {
        const name = request.params.name;
        const args = request.params.arguments || {};

        // F5: token fixo usado de uma rede nova só segue depois que o dono confirma
        // pelo link no portal (o gateway reconsulta o portal a cada chamada).
        if (ctx.stepUp) return refuse(stepUpText(ctx.stepUp));

        // Canal WhatsApp: só as ferramentas da lista, sem subconsulta nem filtro por dado
        // pessoal. Vem ANTES de tudo (ajuda, memória, roteamento): a lista é fechada.
        if (name === 'mge_relatorio_gerar' && ctx.currentAllowed() && ctx.currentFeatures()?.whatsapp?.graficos !== true) {
            return refuse('RECUSADO: gráficos e PDF pelo WhatsApp não estão ligados para esta empresa. O administrador liga em Integrações, na aba do WhatsApp. Responda em texto, com mge_crud_resumir.');
        }
        const channelRefusal = checkChannel(name, args, ctx.currentAllowed(), escondeDaPessoa(ctx.pessoaPode()));
        if (channelRefusal) return refuse(channelRefusal);

        // Base de conhecimento (sankhya-ajuda): intercepta ANTES do roteamento e
        // do write-gate — é read-only e independe de cliente/sessão ERP. Gate por
        // empresa: exige features.knowledgeBase.enabled do cliente (single: fixo;
        // multi: do cliente ativo — sem cliente selecionado => bloqueia). ajuda
        // fora do ar não derruba o gateway (try/catch).
        if (isAjudaTool(name)) {
            if (!(ajudaEnabled() && ctx.currentFeatures()?.knowledgeBase?.enabled)) {
                return refuse('Recurso "Base de conhecimento" não habilitado para este cliente.');
            }
            try {
                return await callAjuda(name, args);
            } catch (e) {
                return textResult(`Base de conhecimento indisponível no momento: ${e?.message || e}`, true);
            }
        }

        // Memória (P2): intercepta ANTES do roteamento/write-gate — as writes são
        // do portal (ai-memory), não do ERP. Gate por empresa (features.memory.
        // enabled) + exige clientId (empresa) resolvido. O gateway só repassa
        // {kind, token} + clientId ao portal, que re-deriva o userId e opera no
        // ai-memory como o usuário. best-effort: falha não derruba a sessão.
        if (isMemoryTool(name)) {
            if (!ctx.currentFeatures()?.memory?.enabled) {
                return refuse('Recurso "Memória" não habilitado para este cliente.');
            }
            const clientId = ctx.currentClientId();
            if (!clientId) {
                return refuse('Selecione um cliente antes de usar a memória (sankhya_selecionar_cliente).');
            }
            try {
                return await handleMemoryCall(name, args, { kind: ctx.identity.kind, token: ctx.identity.token, clientId });
            } catch (e) {
                return textResult(`Memória indisponível no momento: ${e?.message || e}`, true);
            }
        }

        // Relatórios salvos: guardados no portal (não no ERP), por empresa e dono. Só o token da
        // sessão e a empresa ativa vão ao portal; userId/clientId dos argumentos são ignorados.
        // Os passos são executados pelo modelo com as ferramentas normais (travas valem em cada um).
        if (isReceitaTool(name)) {
            const clientId = ctx.currentClientId();
            if (!clientId) {
                return refuse('Selecione um cliente antes de usar os relatórios salvos (sankhya_selecionar_cliente).');
            }
            try {
                return await handleReceitaCall(name, args, { kind: ctx.identity.kind, token: ctx.identity.token, clientId, allowed: ctx.currentAllowed() });
            } catch (e) {
                return textResult(`Relatórios salvos indisponíveis no momento: ${e?.message || e}`, true);
            }
        }

        // Histórico de conversas do WhatsApp: guardado no portal (cifrado), nunca no ERP. Só no canal
        // WhatsApp; a pessoa sai do token da sessão, e a empresa é a ativa (argumentos não escolhem).
        if (isConversaTool(name)) {
            const allowed = ctx.currentAllowed();
            if (!allowed || !allowed.has(name)) {
                return refuse('O histórico de conversas só está disponível no assistente do WhatsApp.');
            }
            const clientId = ctx.currentClientId();
            if (!clientId) {
                return refuse('Selecione um cliente antes de buscar nas conversas anteriores (sankhya_selecionar_cliente).');
            }
            try {
                return await handleConversaCall(name, args, { kind: ctx.identity.kind, token: ctx.identity.token, clientId });
            } catch (e) {
                return textResult(`Histórico de conversas indisponível no momento: ${e?.message || e}`, true);
            }
        }

        if (ctx.mode === 'multi') {
            const router = ctx.router;
            if (isRoutingTool(name)) {
                if (name === ROUTING_TOOLS.list) return textResult(await router.listClientsText());
                ctx.trocas = (ctx.trocas ?? 0) + 1;
                const r = await router.selectClient(args.cliente).finally(() => { ctx.trocas++; });
                // P3: ao selecionar o cliente, anexa o briefing da memória do time
                // da empresa agora ativa (best-effort; '' se desabilitado/vazio).
                // Glossário da empresa escolhida vem antes do briefing ('' se não houver).
                // Relatórios salvos da empresa escolhida, junto do glossário ('' se não houver).
                const brief = r.ok
                    ? glossarioBlock(ctx.currentGlossario()) + await receitasBlock(ctx.identity, ctx.currentClientId())
                        + await memoryBriefingBlock(ctx, ctx.currentClientId())
                    : '';
                return r.ok ? textResult(r.text + brief) : refuse(r.text, r.resumo);
            }
            const antes = await router.respostaSemCliente(name, args);
            if (antes) return antes;
            const act = await router.requireActive();
            if (!act.ok) return refuse(act.text, act.resumo);
            if (name === 'mge_mobile_login' && Object.keys(args).filter((k) => k !== 'cliente').length) {
                return refuse('Use somente as credenciais já configuradas; não informe usuário/senha nos argumentos.');
            }
            const trocas = ctx.trocas ?? 0;
            if (!READ_TOOLS.has(name)) {
                const chk = await router.assertWriteTarget(args.cliente, name);
                if (!chk.ok) return refuse(chk.text, chk.resumo);
            }
            let { cliente, ...fwd } = args; // remove o eco de roteamento antes de encaminhar
            const refusedMulti = await ctx.guardTables(name, fwd, router.activeUpstream());
            if (refusedMulti) return refuse(refusedMulti);
            const deniedMulti = await ctx.guardPerm(name, fwd, router.activeUpstream());
            if (deniedMulti) return refuse(deniedMulti);
            const centralMulti = await ctx.filtrarCentral(request, name, fwd, router.activeUpstream());
            if (centralMulti?.recusa) return refuse(centralMulti.recusa);
            if (centralMulti) fwd = centralMulti.args;
            // as travas acima valem para o cliente em que a chamada começou
            if ((ctx.trocas ?? 0) !== trocas) return refuse('RECUSADO: o cliente ativo foi trocado durante esta chamada, e nada foi enviado. Confira o cliente e repita.');
            const result = isUploadCall(name, fwd)
                ? await handleUpload(name, fwd, router.activeUpstream(), router.activeAccessKey(), router.activeName())
                : await chamarFilho(router.activeUpstream(), { name, arguments: comMarca(name, fwd, router.activeAgentAccess?.(), centralMulti) }, callOptionsFor(name));
            const p = router.activeProfile() || {};
            const context = `MCP=portal:${router.activeName()}; empresa=${p.company}; ambiente=${p.environment}; URL=${p.url}; usuário=${p.user}`;
            // P4: captura automática (fire-and-forget) de escritas ERP bem-sucedidas.
            if (!isUploadCall(name, fwd)) fireCapture(ctx, name, fwd, result);
            if (result.isError) return { ...result, content: [{ type: 'text', text: context }, ...result.content] };
            return comAviso(result, centralMulti);
        }

        // ── single (cliente fixo: ?profile ou OAuth de 1 cliente) ──
        const { agentAccess, _upstream: upstream } = ctx;
        const parado = loginBlocked || await cadastroMudou(name, ctx.identity, agentAccess);
        if (parado) return refuse(parado);
        if (name === 'mge_mobile_login' && Object.keys(args).length) {
            return refuse('Use somente as credenciais já configuradas no portal; não informe usuário ou senha nos argumentos.');
        }
        const refused = await ctx.guardTables(name, args, upstream);
        if (refused) return refuse(refused);
        const denied = await ctx.guardPerm(name, args, upstream);
        if (denied) return refuse(denied);
        const central = await ctx.filtrarCentral(request, name, args, upstream);
        if (central?.recusa) return refuse(central.recusa);
        const result = isUploadCall(name, args)
            ? await handleUpload(name, args, upstream, agentAccess.key, agentAccess.name)
            : await chamarFilho(upstream, { name, arguments: comMarca(name, central?.args ?? args, agentAccess, central) }, callOptionsFor(name));
        const { name: accName, profile } = agentAccess;
        const detail = JSON.stringify(result);
        const context = `MCP=${accName}; empresa=${profile.company}; ambiente=${profile.environment}; URL=${profile.url}; usuário=${profile.user}`;
        // P4: captura automática (fire-and-forget) de escritas ERP bem-sucedidas.
        if (!isUploadCall(name, args)) fireCapture(ctx, name, args, result);
        if (falhaDeLogin(result)) loginBlocked = `${context}; erro=${detail}; aguardar correção confirmada antes de uma nova sessão.`;
        if (result.isError || loginBlocked) return { ...result, content: [{ type: 'text', text: context }, ...result.content] };
        return comAviso(result, central);
    };
    // Auditoria por chamada: toda saída (ok, erro do ERP ou recusa de uma trava) vira um
    // registro no portal, ligado ao usuário do token. Não atrasa a resposta.
    // Canal WhatsApp: dados pessoais saem mascarados (LGPD), qualquer que seja a ferramenta.
    // Demais agentes: conforme as opções da empresa (core/protecao-dados.js).
    // Arquivo vira link ANTES da máscara (a máscara só deixa passar texto); recusa é texto do próprio
    // gateway e precisa continuar marcada como recusa.
    const handleMasked = (request) => comProtecao(ctx, request,
        async (r) => arquivos.substituir(await handleCall(r), baseDoGateway()), refuse, REFUSALS);
    server.setRequestHandler(CallToolRequestSchema, (request) => auditedCall(ctx, request, handleMasked));

    return server;
}

// Abre a sessão conforme a identidade do token do portal. O roteamento é o
// mesmo definido no multi-cliente:
//  - OAuth com cliente fixo no token          → single (sem fricção);
//  - ?profile=<clientId> (token de agente)     → single, preso ao cliente;
//  - token de agente sem ?profile / OAuth amplo → multi (selecionar_cliente).
async function openContext(req) {
    const ctx = await openRouting(req);
    ctx.publicBase = publicBaseFor(req);
    // Identidade da sessão para as ferramentas de memória (P2): o gateway só
    // repassa {kind, token} ao portal, que re-deriva o userId server-side (o
    // gateway nunca conhece o userId — isolamento por desenho). Gravado uma vez
    // por sessão; o clientId ativo é resolvido por chamada (ctx.currentClientId).
    ctx.identity = { kind: req.identity.kind, token: req.identity.token };
    return ctx;
}

async function openRouting(req) {
    const ensureChild = async (aa) => (await getUpstreamClient(aa)).client;
    const { kind, token } = req.identity;

    if (kind === 'oauth') {
        const who = await myClientsVia({ oauthToken: token });
        if (who.mode === 'single' && who.pinnedClientId) {
            return { mode: 'single', agentAccess: await resolveViaOAuth(token) };
        }
        const router = createClientRouter({ identity: { oauthToken: token }, who, ensureChild, identify: identidadeGateway });
        await router.init();
        return { mode: 'multi', router };
    }

    const profile = String(req.query.profile || '').trim();
    if (profile) {
        return { mode: 'single', agentAccess: await resolveViaPortalClient(token, profile) };
    }
    const who = await myClientsVia({ agentToken: token });
    const router = createClientRouter({ identity: { agentToken: token }, who, ensureChild, identify: identidadeGateway });
    await router.init();
    return { mode: 'multi', router };
}

app.post("/mcp", auth, async (req, res) => {
    try {
        if (req.header("mcp-session-id")) {
            const found = await sessionFor(req, res);
            if (!found) return;
            await found.entry.transport.handleRequest(req, res, req.body);
            return;
        }

        if (!isInitializeRequest(req.body)) {
            res.status(400).type("application/json").json({ error: "bad_request", message: "Sessão não iniciada. Envie um initialize antes de outras requisições." });
            return;
        }

        // Credencial recusada cai no openContext com a mensagem do portal (401/403).
        const pedidoEm = Date.now();
        const first = await checkIdentity({ ...credOf(req.identity), ...fromOf(req) });
        const ctx = await openContext(req);
        ctx.stepUp = first.stepUp;
        const mcpServer = await buildMcpServerFor(ctx);
        const newId = randomUUID();
        const identityHash = req.identity.hash;
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => newId,
            onsessioninitialized: (sid) => {
                if (!sessions.has(sid)) {
                    sessions.set(sid, { server: mcpServer, transport, identityHash, ctx, lastActivityAt: Date.now(), checkedAt: pedidoEm });
                }
            }
        });

        transport.onclose = () => {
            // P6b: encerra as sessões de memória abertas (ai-memory marca ended_at
            // e consolida a sessão numa página de resumo). Best-effort, não bloqueia.
            fireSessionEndAll(ctx);
            jarUploads.dropOwner(ctx.uploadOwner);
            if (transport.sessionId) sessions.delete(transport.sessionId);
        };

        sessions.set(newId, { server: mcpServer, transport, identityHash, ctx, lastActivityAt: Date.now(), checkedAt: pedidoEm });
        await mcpServer.connect(transport);
        res.setHeader("Mcp-Session-Id", newId);
        await transport.handleRequest(req, res, req.body);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[gateway] erro em POST /mcp: ${msg}`);
        if (res.headersSent) return;
        // Token recusado pelo portal (inválido, expirado, revogado) → 401.
        if (err?.status === 401) {
            rejectUnauthorized(res, `Token do portal recusado: ${msg}`);
            return;
        }
        if (err?.status === 403) {
            res.status(403).type("application/json").json({ error: "forbidden", message: msg });
            return;
        }
        res.status(500).type("application/json").json({ error: "internal_error", message: msg });
    }
});

app.get("/mcp", auth, async (req, res) => {
    const found = await sessionFor(req, res);
    if (!found) return;
    await found.entry.transport.handleRequest(req, res);
});

app.delete("/mcp", auth, async (req, res) => {
    const found = await sessionFor(req, res);
    if (!found) return;
    try { await found.entry.transport.close(); } catch (e) { /* best-effort */ }
    sessions.delete(found.sessionId);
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
    console.error(`[gateway] sankhya-mcp HTTP gateway rodando em http://${HOST}:${PORT} (autenticação: portal)`);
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
