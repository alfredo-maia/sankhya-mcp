// core/relay.js
// Roteia consultas entre a acao interna McpRelayAction (br.com.dm.sankhya.mcp,
// disparada por ActionButtonsSP.executeJava) e o DbExplorerSP.executeQuery direto.
//
// Motivacao: com o opcional de Gateway ligado, a chamada externa mobile-login
// exige Bearer Token. A acao interna roda in-process (sem token por-operacao),
// mas seu disparo unico (executeJava) ainda e externo. Este modulo permite
// escolher o caminho e cair em fallback de forma transparente.
//
// Estrategia (SANKHYA_QUERY_STRATEGY): "auto" (default) | "relay" | "direct".
//   auto   -> tenta relay se configurado; em falha, cai para o direto.
//   relay  -> somente relay (erro se nao configurado/falhar).
//   direct -> somente DbExplorer direto.
import { callJson, callXml, wrapServiceRequest } from './http.js';
import { HTTP_TIMEOUT_MS, log } from './config.js';
import { GravacaoSemResposta, NadaGravado } from './gravacao-sem-resposta.js';

const RELAY_PREFIX = 'DM_MCP_RELAY_V1:';
const RELAY_CLASS = 'br.com.dm.sankhya.mcp.McpRelayAction';

// Dicionário de Dados: resourceID padrão das gravações de dicionário.
const DD_RESOURCE = 'br.com.sankhya.core.cfg.DicionarioDados';
// Entidades que a trava snk.block.create.btn.action.api (4.36) recusa por API mobile.
// Para elas, em "auto", roteamos o saveRecord pelo relay interno (ServiceCaller).
const PROTECTED_SAVE_ENTITIES = new Set(['Campo', 'BotaoAcao', 'EventoProgramavel']);

// Config do relay a partir do ambiente. actionId = id do Botao de Acao que aponta
// para McpRelayAction no ERP (diferente do botao do ativador de modulos).
//
// O gateway é multi-target (um process.env atende vários ERPs), e o botão do relay
// (IDBTNACAO) é específico de cada ERP. Por isso cada chave aceita um override por
// target — SANKHYA_<TARGET>_RELAY_ACTION_ID — com fallback para a chave global.
// O <TARGET> é o SANKHYA_TARGET do processo filho (ex.: SOCIAL).
function envForTarget(suffix) {
    const target = String(process.env.SANKHYA_TARGET || '').trim().toUpperCase();
    const scoped = target ? process.env[`SANKHYA_${target}_${suffix}`] : undefined;
    return scoped != null && scoped !== '' ? scoped : process.env[`SANKHYA_${suffix}`];
}

export function relayConfig() {
    const actionId = envForTarget('RELAY_ACTION_ID');
    if (!actionId || !/^[1-9][0-9]*$/.test(String(actionId))) return null;
    const masterEntity = envForTarget('RELAY_MASTER_ENTITY') || 'DMEXE';
    return {
        actionId: String(actionId),
        masterEntity,
        // O ButtonAuthorization do ERP confere a permissão do botão na TDDPER como
        // <resourceID da chamada>.<IDBTNACAO>. Sem resourceID na URL ele nem consulta
        // e só o SUP passa. A tela adicional da instância grava a liberação como
        // br.com.sankhya.menu.adicional.<INSTANCIA>.<IDBTNACAO>: mandamos o mesmo
        // resourceID que a tela manda. Não amplia acesso: o ERP ainda exige a
        // liberação do usuário (ou do grupo dele) naquele botão.
        resourceId: envForTarget('RELAY_RESOURCE_ID') || relayDefaultResource(masterEntity),
        className: RELAY_CLASS,
    };
}

// resourceID da tela adicional da instância (ex.: DMEXE → br.com.sankhya.menu.adicional.DMEXE).
export function relayDefaultResource(instancia) {
    const nome = String(instancia || '').trim();
    return /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(nome) ? `br.com.sankhya.menu.adicional.${nome}` : null;
}

export function isRelayConfigured() {
    return relayConfig() !== null;
}

export function queryStrategy() {
    const s = (envForTarget('QUERY_STRATEGY') || 'auto').toLowerCase();
    return ['auto', 'relay', 'direct'].includes(s) ? s : 'auto';
}

// Estratégia de ESCRITA de dicionário (independente da de consulta).
//   auto   -> relay só para as entidades travadas (quando configurado); senão direto.
//   relay  -> sempre relay (erro se não configurado/falhar).
//   direct -> sempre saveRecord direto (comportamento antigo; bate na trava 4.36).
export function writeStrategy() {
    const s = (envForTarget('WRITE_STRATEGY') || 'auto').toLowerCase();
    return ['auto', 'relay', 'direct'].includes(s) ? s : 'auto';
}

function rootEntityOf(innerXml) {
    const m = /rootEntity\s*=\s*["']([^"']+)["']/.exec(String(innerXml || ''));
    return m ? m[1] : null;
}

/** O Sankhya barrou a ação antes de executá-la? Só vale a resposta dele, com uma recusa de acesso conhecida. */
const recusadaAntes = (data) => data?.serviceName === 'ActionButtonsSP.executeJava' && ['0', '3'].includes(data.status)
    && /^(FORBIDDEN|(Erro interno\. )?Não autorizado\.?)$/i.test(String(data.statusMessage?.$ ?? data.statusMessage ?? '').trim());

// ilegivel: erro usado quando a resposta não prova o que aconteceu.
function parseRelayResponse(data, operation, ilegivel = (motivo) => new Error(motivo)) {
    // vazia ou HTML: a ação pode ter rodado
    if (data?.status === undefined) throw ilegivel('Retorno do relay sem status.');
    if (!['1', '2'].includes(String(data.status))) {
        let message = data?.statusMessage?.$ ?? data?.statusMessage ?? 'sem mensagem';
        const motivo = `Relay recusado pelo servico nativo: ${String(message).slice(0, 600)}`;
        throw recusadaAntes(data) ? new NadaGravado(motivo) : ilegivel(motivo);
    }
    let message = data?.statusMessage?.$ ?? data?.statusMessage;
    if (typeof message !== 'string') throw ilegivel('Retorno do relay sem protocolo verificavel.');
    message = message.trim();
    if (!message.startsWith(RELAY_PREFIX)) {
        try {
            const decoded = Buffer.from(message, 'base64').toString('utf8');
            if (!decoded.includes('�')) message = decoded.trim();
        } catch { /* mantem original */ }
    }
    if (!message.startsWith(RELAY_PREFIX)) throw ilegivel('Retorno do relay sem protocolo DM_MCP_RELAY_V1.');
    let out;
    try { out = JSON.parse(message.slice(RELAY_PREFIX.length)); } catch { throw ilegivel('JSON do relay invalido.'); }
    if (out.protocol !== 1 || out.operation !== operation) throw ilegivel('Protocolo/operacao do relay divergente.');
    if (out.ok === false) {
        const motivo = `Relay falhou [${out.error || 'erro'}]: ${out.message || ''}`;
        // Validações da própria ação (McpRelayAction.java), todas antes de chamar o serviço.
        const recusouPedido = out.error === 'IllegalArgumentException' && /^(OPERACAO|ENTITY|DATASET|SERVICE|rootEntity) /.test(out.message);
        throw recusouPedido ? new NadaGravado(motivo) : ilegivel(motivo);
    }
    if (out.ok !== true) throw ilegivel('Relay não confirmou o resultado.');
    return out;
}

// Executa um SELECT via McpRelayAction (interno). Normaliza para o formato do
// DbExplorer (responseBody.rows = array de arrays; fieldsMetadata = colunas),
// para preservar o contrato de quem consome mge_dbexplorer_query.
export async function relayQuery(sql, prazo = null) {
    const cfg = relayConfig();
    if (!cfg) throw new Error('Relay nao configurado (defina SANKHYA_RELAY_ACTION_ID).');
    const params = [
        { paramName: 'OPERACAO', type: 'S', $: 'QUERY' },
        { paramName: 'SQL', type: 'S', $: String(sql) },
    ];
    const result = await callJson('ActionButtonsSP.executeJava', {
        javaCall: {
            actionID: cfg.actionId,
            masterEntityName: cfg.masterEntity,
            rows: { row: [] },
            params: { param: params },
        },
    }, { retrySession: 'status3', resourceID: cfg.resourceId, prazo, leitura: true });

    const out = parseRelayResponse(result.data, 'QUERY');
    const columns = Array.isArray(out.columns) ? out.columns : [];
    const rawRows = Array.isArray(out.rows) ? out.rows : [];
    const rows = rawRows.map(r =>
        columns.map(c => (r && Object.prototype.hasOwnProperty.call(r, c)) ? r[c] : null));
    return {
        status: '1',
        responseBody: { fieldsMetadata: columns.map(name => ({ name })), rows },
        __via: 'relay',
        __rowCount: out.rowCount,
        __truncated: out.truncated === true,
    };
}

async function directQuery(sql, prazo) {
    const r = await callJson('DbExplorerSP.executeQuery', { sql }, { prazo });
    return { ...r.data, __via: 'direct' };
}

// Prazo da consulta inteira (os dois caminhos juntos), sem o tempo de login. O gateway espera mais (core/tool-timeouts.js).
const QUERY_TIMEOUT_MS = Number(process.env.SANKHYA_QUERY_TIMEOUT_MS) || 2 * HTTP_TIMEOUT_MS;

const MINIMO_RESERVA_MS = 500;

/** O ERP recebeu a consulta e não respondeu a tempo? Demora no login ou no token não conta: nada foi enviado. */
const consultaSemResposta = (e) => /ActionButtonsSP\.executeJava|DbExplorerSP\.executeQuery/.test(e?.config?.url ?? '')
    && (['ECONNABORTED', 'ETIMEDOUT'].includes(e.code) || [408, 504, 524].includes(e.response?.status));

const consultaLenta = (ms) => new Error(`O Sankhya não respondeu a esta consulta em ${Math.round(ms / 1000)} s. Ela não foi enviada de novo e ainda pode estar rodando lá. `
    + 'Não repita a mesma consulta: filtre por período, empresa ou chave, peça menos colunas ou use COUNT/SUM com GROUP BY.');

// Consulta com selecao de estrategia e fallback transparente.
// Retorna sempre no formato DbExplorer, anotado com __via (e __fallbackFrom/__fallbackReason quando houve downgrade).
export async function smartQuery(sql, { strategy } = {}) {
    const prazo = { restaMs: QUERY_TIMEOUT_MS };
    try {
        return await consultar(sql, strategy || queryStrategy(), prazo);
    } catch (e) {
        throw consultaSemResposta(e) ? consultaLenta(QUERY_TIMEOUT_MS - prazo.restaMs) : e;
    }
}

async function consultar(sql, mode, prazo) {
    if (mode === 'direct') return directQuery(sql, prazo);
    if (mode === 'relay') return relayQuery(sql, prazo);

    // auto
    if (!isRelayConfigured()) return directQuery(sql, prazo);
    try {
        return await relayQuery(sql, prazo);
    } catch (relayErr) {
        // o ERP já está com a consulta: mandar pelo outro caminho a faria rodar duas vezes
        if (consultaSemResposta(relayErr)) throw relayErr;
        if (prazo.restaMs < MINIMO_RESERVA_MS) throw relayErr; // seria cortada logo depois de chegar ao ERP
        log({ level: 'warn', tool: 'smartQuery', msg: 'relay falhou; fallback para direto', error: relayErr.message });
        try {
            const d = await directQuery(sql, prazo);
            d.__fallbackFrom = 'relay';
            d.__fallbackReason = relayErr.message;
            return d;
        } catch (directErr) {
            if (consultaSemResposta(directErr)) throw directErr;
            throw new Error(`Ambos os caminhos falharam. Relay: ${relayErr.message} | Direto: ${directErr.message}`);
        }
    }
}

// ───────────── Escrita de dicionário por dentro do ERP (alternativa A) ─────────────

// Executa um CRUDServiceProvider.saveRecord DENTRO do ERP, via McpRelayAction
// (OPERACAO=SAVE_RECORD). A ação roda o save por ServiceCaller (sessão interna,
// mobileLogin=false), passando limpo pela trava snk.block.create.btn.action.api (4.36).
//
// `innerXml` é o <dataSet rootEntity="..."> já montado (o mesmo das gravações diretas).
// Retorna `data` no shape que fieldWriteResult/jsonResult esperam:
//   sucesso  -> { status: '1', responseBody, __via:'relay' }
//   recusado -> { status, statusMessage }  (a trava ou outra validação do serviço)
export async function relaySaveRecord(entity, innerXml) {
    const cfg = relayConfig();
    if (!cfg) throw new Error('Relay não configurado (defina SANKHYA_RELAY_ACTION_ID).');
    const params = [
        { paramName: 'OPERACAO', type: 'S', $: 'SAVE_RECORD' },
        { paramName: 'ENTITY', type: 'S', $: String(entity) },
        { paramName: 'DATASET', type: 'S', $: String(innerXml) },
    ];
    const result = await callJson('ActionButtonsSP.executeJava', {
        javaCall: {
            actionID: cfg.actionId,
            masterEntityName: cfg.masterEntity,
            rows: { row: [] },
            params: { param: params },
        },
    }, { retrySession: 'status3', resourceID: cfg.resourceId });

    const semConfirmacao = (motivo) => new GravacaoSemResposta(`A gravação de ${entity} foi enviada ao Sankhya, mas não houve confirmação. ${motivo}`);
    const out = parseRelayResponse(result.data, 'SAVE_RECORD', semConfirmacao);
    if (out.saved === false) {
        return { status: out.serviceStatus || '0', statusMessage: out.serviceMessage || 'saveRecord recusado pelo serviço interno.', __via: 'relay' };
    }
    if (out.saved !== true) throw semConfirmacao('O relay não disse se gravou.');
    return { status: '1', responseBody: out.responseBody ?? null, __via: 'relay' };
}

// Decide relay × direto para um saveRecord de dicionário e retorna sempre `data`
// no shape do ERP. `innerXml` é o <dataSet>; não vem embrulhado em serviceRequest.
export async function saveRecordRouted({ innerXml, resourceID = DD_RESOURCE, clientEvents = true } = {}) {
    const entity = rootEntityOf(innerXml);
    const mode = writeStrategy();
    const isProtected = entity != null && PROTECTED_SAVE_ENTITIES.has(entity);
    // O relay só atende as entidades travadas (a allowlist do ERP recusa as demais).
    // Entidade não-protegida grava sempre direto, qualquer que seja a estratégia.
    const useRelay = isProtected && mode !== 'direct' && (mode === 'relay' || isRelayConfigured());

    if (useRelay) {
        try {
            return await relaySaveRecord(entity, innerXml);
        } catch (relayErr) {
            // sem prova de que nada foi gravado, mandar pelo outro caminho poderia gravar duas vezes
            if (mode === 'relay' || !(relayErr instanceof NadaGravado)) throw relayErr;
            log({ level: 'warn', tool: 'saveRecordRouted', msg: 'relay falhou; fallback para saveRecord direto', entity, error: relayErr.message });
            // cai para o direto (que provavelmente baterá na trava, com erro informativo)
        }
    }
    const xml = wrapServiceRequest('CRUDServiceProvider.saveRecord', innerXml, { withClientEventList: clientEvents });
    const r = await callXml('CRUDServiceProvider.saveRecord', xml, { module: 'mge', resourceID, retrySession: false });
    return r.data;
}
