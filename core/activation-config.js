import path from 'node:path';

const own = (object, key) => object && Object.hasOwn(object, key) ? object[key] : null;

export function activationSelection(document, { target, profile }) {
    if (target === 'AGENT_ENV' && !profile) {
        throw new Error('Perfil do agente ausente no processo MCP. Reconecte ao gateway atualizado; não use uma configuração global AGENT_ENV.');
    }
    const source = profile ? 'profiles' : 'clients';
    const key = profile || target;
    return { source, key, entry: own(document?.[source], key) };
}

function normalizedUrl(value) {
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
        url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/mge$/i, '');
        return url.toString().replace(/\/$/, '');
    } catch { throw new Error('URL do ativador inválida; informe a URL do ERP sem credenciais ou parâmetros.'); }
}

function validateBinding(config, context) {
    if (normalizedUrl(config.baseUrl) !== normalizedUrl(context.baseUrl)) throw new Error('URL do ativador difere do ambiente atual.');
    for (const key of ['actionId', 'activatorModuleId']) {
        if (!Number.isSafeInteger(config[key]) || config[key] <= 0) throw new Error(`Configuração inválida: ${key}.`);
    }
    if (typeof config.masterEntity !== 'string' || !config.masterEntity.trim()) throw new Error('Configure masterEntity do botão ativador.');
    if (config.resourceId != null && (typeof config.resourceId !== 'string' || !config.resourceId.trim()
        || config.resourceId !== config.resourceId.trim() || config.resourceId.length > 300)) throw new Error('Configuração inválida: resourceId.');
    // nodeUrls (opcional): URLs diretas por nó para a invalidação nó-a-nó, quando não
    // dá para derivar de expectedNodes + porta/esquema da baseUrl.
    if (config.nodeUrls != null && (!Array.isArray(config.nodeUrls) || !config.nodeUrls.length
        || !config.nodeUrls.every(u => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } })))
        throw new Error('Configuração inválida: nodeUrls (lista de URLs http/https por nó).');
    // Estratégia de invalidação no upload gerenciado: 'activate' (padrão, handshake por nó)
    // ou 'internal' (fan-out interno sem VPN via INVALIDATE_CLUSTER).
    if (config.clusterInvalidation != null && !['internal', 'activate'].includes(config.clusterInvalidation))
        throw new Error('Configuração inválida: clusterInvalidation (use "internal" ou "activate").');
}

function resolved(document, config, context) {
    return { ...config, profile: context.profile || null,
        stateDir: path.resolve(document.stateDir || path.join(context.root, 'var/module-deployments')),
        activationAttempts: config.activationAttempts === 1 ? 1 : 2 };
}

export function resolveRegistrationConfig(document, context) {
    const { entry: config } = activationSelection(document, context);
    if (!config) return null;
    // REGISTER permite descobrir a topologia antes de habilitar ACTIVATE/RESET_EVENTS.
    validateBinding(config, context);
    if (config.cluster != null && typeof config.cluster !== 'boolean') throw new Error('Configuração inválida: cluster.');
    const nodes = config.expectedNodes ?? [];
    if (!Array.isArray(nodes) || nodes.some(node => typeof node !== 'string' || !node.trim() || node !== node.trim() || node.includes(','))
        || new Set(nodes).size !== nodes.length) throw new Error('Configuração inválida: expectedNodes.');
    return { ...resolved(document, config, context), expectedNodes: nodes, registrationOnly: true };
}

// INVALIDATE dispara a invalidação de cache de módulo em broadcast nativo (clearCache)
// para todos os nós do cluster. Não depende da lista de nós (nenhum ACK por nó é
// aguardado), mas exige o cadastro habilitado — por isso aceita expectedNodes vazio,
// ao contrário de resolveActivationConfig, que exige a topologia completa para o ACTIVATE.
// Alvos da invalidação nó-a-nó: URLs diretas de config.nodeUrls, senão derivadas de
// expectedNodes (hosts/IPs) com o esquema e a porta da baseUrl. Função pura.
export function nodeTargets(config) {
    if (Array.isArray(config.nodeUrls) && config.nodeUrls.length) {
        return config.nodeUrls.map(u => ({ node: new URL(u).hostname, url: u.replace(/\/+$/, '') }));
    }
    const base = new URL(config.baseUrl);
    const port = base.port ? `:${base.port}` : '';
    return (config.expectedNodes || []).map(node => ({ node, url: `${base.protocol}//${node}${port}` }));
}

export function resolveInvalidationConfig(document, context) {
    const { entry: config } = activationSelection(document, context);
    if (!config) return null;
    if (typeof config.enabled !== 'boolean') throw new Error('Configuração inválida: enabled deve ser booleano.');
    if (!config.enabled) return null;
    validateBinding(config, context);
    if (typeof config.cluster !== 'boolean') throw new Error('Configuração inválida: cluster.');
    const nodes = config.expectedNodes ?? [];
    if (!Array.isArray(nodes) || nodes.some(node => typeof node !== 'string' || !node.trim() || node !== node.trim() || node.includes(','))
        || new Set(nodes).size !== nodes.length) throw new Error('Configuração inválida: expectedNodes.');
    return { ...resolved(document, config, context), expectedNodes: nodes, invalidateOnly: true };
}

// Os nós não se digitam: o REGISTER lê a topologia do cluster no ERP. Na sessão
// do portal ele grava os nós no cadastro do cliente (write-back).
const REGISTER_HINT = 'Rode mge_modulo_registrar_ativador com confirm: o REGISTER descobre a topologia no ERP e, na sessão do portal, grava os nós no cadastro do cliente; depois reconecte o MCP. Fora do portal, copie os nós devolvidos para expectedNodes do module-activation.config.json.';
const MISSING_NODES = `Ativador habilitado sem os nós esperados (lista vazia). ${REGISTER_HINT}`;
const INVALID_NODES = `Configure todos os nós esperados: ao menos dois em cluster ou exatamente um em nó único. Confira a topologia real com mge_modulo_registrar_ativador.`;

export function resolveActivationConfig(document, context) {
    const { entry: config } = activationSelection(document, context);
    if (!config) return null;
    if (typeof config.enabled !== 'boolean') throw new Error('Configuração inválida: enabled deve ser booleano.');
    if (!config.enabled) return null;
    validateBinding(config, context);
    if (typeof config.cluster !== 'boolean' || !Array.isArray(config.expectedNodes)
        || config.expectedNodes.some(node => typeof node !== 'string' || !node.trim() || node !== node.trim() || node.includes(','))
        || new Set(config.expectedNodes).size !== config.expectedNodes.length
        || config.expectedNodes.length < (config.cluster ? 2 : 1) || (!config.cluster && config.expectedNodes.length !== 1)) {
        throw new Error(Array.isArray(config.expectedNodes) && config.expectedNodes.length === 0 ? MISSING_NODES : INVALID_NODES);
    }
    return resolved(document, config, context);
}

export function activationStatus(document, context) {
    const selection = activationSelection(document, context);
    let config = null, configError = null;
    try { config = resolveActivationConfig(document, context); }
    catch (e) { configError = e.message; }
    const entry = selection.entry;
    let registrationReady = false;
    try { registrationReady = !!resolveRegistrationConfig(document, context); } catch { /* cadastro incompleto continua visível no diagnóstico */ }
    return { consultaSomenteLocal: true, perfil: context.profile || null, target: context.target,
        entrada: `${selection.source}.${selection.key}`, cadastroEncontrado: !!entry,
        habilitado: entry?.enabled === true, configurado: !!config, cadastroValidoParaRegistro: registrationReady, instalacaoNoErpVerificada: false,
        ...(entry ? { actionId: entry.actionId, activatorModuleId: entry.activatorModuleId,
            masterEntity: entry.masterEntity, resourceId: entry.resourceId, cluster: entry.cluster, expectedNodes: entry.expectedNodes } : {}),
        ...(configError ? { erroConfiguracao: configError } : {}),
        orientacao: config ? 'Configuração local selecionada e validada. Isso não comprova instalação ou registro no ERP.'
            : registrationReady && entry?.enabled === true && Array.isArray(entry.expectedNodes) && entry.expectedNodes.length === 0 ? MISSING_NODES
            : registrationReady && configError ? `${configError} O cadastro permite mge_modulo_registrar_ativador para conferir a topologia.`
            : registrationReady ? 'O cadastro permite mge_modulo_registrar_ativador, com confirmação e permissão de escrita, mesmo desabilitado. Use REGISTER para obter a topologia, confira todos os nós e só então habilite ativação/cache.'
                : `Complete URL, actionId, activatorModuleId e masterEntity em ${selection.source}[${JSON.stringify(selection.key)}]. REGISTER permite descobrir os nós antes de habilitar ativação/cache.` };
}
