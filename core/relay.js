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
import { callJson } from './http.js';
import { log } from './config.js';

const RELAY_PREFIX = 'DM_MCP_RELAY_V1:';
const RELAY_CLASS = 'br.com.dm.sankhya.mcp.McpRelayAction';

// Config do relay a partir do ambiente. actionId = id do Botao de Acao que aponta
// para McpRelayAction no ERP (diferente do botao do ativador de modulos).
export function relayConfig() {
    const actionId = process.env.SANKHYA_RELAY_ACTION_ID;
    if (!actionId || !/^[1-9][0-9]*$/.test(String(actionId))) return null;
    return {
        actionId: String(actionId),
        masterEntity: process.env.SANKHYA_RELAY_MASTER_ENTITY || 'DMEXE',
        resourceId: process.env.SANKHYA_RELAY_RESOURCE_ID || null,
        className: RELAY_CLASS,
    };
}

export function isRelayConfigured() {
    return relayConfig() !== null;
}

export function queryStrategy() {
    const s = (process.env.SANKHYA_QUERY_STRATEGY || 'auto').toLowerCase();
    return ['auto', 'relay', 'direct'].includes(s) ? s : 'auto';
}

function parseRelayResponse(data, operation) {
    if (!['1', '2'].includes(String(data?.status))) {
        let message = data?.statusMessage?.$ ?? data?.statusMessage ?? 'sem mensagem';
        throw new Error(`Relay recusado pelo servico nativo: ${String(message).slice(0, 600)}`);
    }
    let message = data?.statusMessage?.$ ?? data?.statusMessage;
    if (typeof message !== 'string') throw new Error('Retorno do relay sem protocolo verificavel.');
    message = message.trim();
    if (!message.startsWith(RELAY_PREFIX)) {
        try {
            const decoded = Buffer.from(message, 'base64').toString('utf8');
            if (!decoded.includes('�')) message = decoded.trim();
        } catch { /* mantem original */ }
    }
    if (!message.startsWith(RELAY_PREFIX)) throw new Error('Retorno do relay sem protocolo DM_MCP_RELAY_V1.');
    let out;
    try { out = JSON.parse(message.slice(RELAY_PREFIX.length)); } catch { throw new Error('JSON do relay invalido.'); }
    if (out.protocol !== 1 || out.operation !== operation) throw new Error('Protocolo/operacao do relay divergente.');
    if (out.ok === false) throw new Error(`Relay falhou [${out.error || 'erro'}]: ${out.message || ''}`);
    return out;
}

// Executa um SELECT via McpRelayAction (interno). Normaliza para o formato do
// DbExplorer (responseBody.rows = array de arrays; fieldsMetadata = colunas),
// para preservar o contrato de quem consome mge_dbexplorer_query.
export async function relayQuery(sql) {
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
    }, { retrySession: false, resourceID: cfg.resourceId });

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

async function directQuery(sql) {
    const r = await callJson('DbExplorerSP.executeQuery', { sql });
    return { ...r.data, __via: 'direct' };
}

// Consulta com selecao de estrategia e fallback transparente.
// Retorna sempre no formato DbExplorer, anotado com __via (e __fallbackFrom/__fallbackReason quando houve downgrade).
export async function smartQuery(sql, { strategy } = {}) {
    const mode = strategy || queryStrategy();

    if (mode === 'direct') return directQuery(sql);
    if (mode === 'relay') return relayQuery(sql);

    // auto
    if (!isRelayConfigured()) return directQuery(sql);
    try {
        return await relayQuery(sql);
    } catch (relayErr) {
        log({ level: 'warn', tool: 'smartQuery', msg: 'relay falhou; fallback para direto', error: relayErr.message });
        try {
            const d = await directQuery(sql);
            d.__fallbackFrom = 'relay';
            d.__fallbackReason = relayErr.message;
            return d;
        } catch (directErr) {
            throw new Error(`Ambos os caminhos falharam. Relay: ${relayErr.message} | Direto: ${directErr.message}`);
        }
    }
}
