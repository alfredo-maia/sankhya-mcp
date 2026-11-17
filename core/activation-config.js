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
        throw new Error('Configure todos os nós esperados: ao menos dois em cluster ou exatamente um em nó único.');
    }
    return resolved(document, config, context);
}

export function activationStatus(document, context) {
    const selection = activationSelection(document, context);
    const config = resolveActivationConfig(document, context);
    const entry = selection.entry;
    let registrationReady = false;
    try { registrationReady = !!resolveRegistrationConfig(document, context); } catch { /* cadastro incompleto continua visível no diagnóstico */ }
    return { consultaSomenteLocal: true, perfil: context.profile || null, target: context.target,
        entrada: `${selection.source}.${selection.key}`, cadastroEncontrado: !!entry,
        habilitado: entry?.enabled === true, configurado: !!config, cadastroValidoParaRegistro: registrationReady, instalacaoNoErpVerificada: false,
        ...(entry ? { actionId: entry.actionId, activatorModuleId: entry.activatorModuleId,
            masterEntity: entry.masterEntity, resourceId: entry.resourceId, cluster: entry.cluster, expectedNodes: entry.expectedNodes } : {}),
        orientacao: config ? 'Configuração local selecionada e validada. Isso não comprova instalação ou registro no ERP.'
            : registrationReady ? 'O cadastro permite mge_modulo_registrar_ativador, com confirmação e permissão de escrita, mesmo desabilitado. Use REGISTER para obter a topologia, confira todos os nós e só então habilite ativação/cache.'
                : `Complete URL, actionId, activatorModuleId e masterEntity em ${selection.source}[${JSON.stringify(selection.key)}]. REGISTER permite descobrir os nós antes de habilitar ativação/cache.` };
}
