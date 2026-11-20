// core/gateway-config.js
// Resolução das credenciais do Gateway POR PERFIL, espelhando core/activation-config.js.
// Um processo = um ambiente (BASE_URL); o arquivo guarda vários perfis e o ativo
// é selecionado por SANKHYA_PROFILE (senão SANKHYA_TARGET) e validado contra o BASE_URL.

const own = (object, key) => (object && Object.hasOwn(object, key) ? object[key] : null);

export function gatewaySelection(document, { target, profile }) {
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
    } catch {
        throw new Error('URL do Gateway inválida no perfil; informe a URL do ERP sem credenciais ou parâmetros.');
    }
}

function attachMode(value) {
    const m = (value || 'reactive').toLowerCase();
    return ['reactive', 'always'].includes(m) ? m : 'reactive';
}

// Retorna a config resolvida do perfil ativo, ou null se não há entrada / está desabilitada.
// Lança em configuração presente porém inválida/incompleta.
export function resolveGatewayConfig(document, context) {
    const { source, key, entry } = gatewaySelection(document, context);
    if (!entry) return null;
    if (entry.enabled === false) return null;

    // Binding opcional: se o perfil declara baseUrl, precisa casar com o ambiente atual.
    if (entry.baseUrl && normalizedUrl(entry.baseUrl) !== normalizedUrl(context.baseUrl)) {
        throw new Error(`Gateway do perfil ${source}[${JSON.stringify(key)}] aponta para URL diferente do ambiente atual.`);
    }

    const { clientId, clientSecret, xToken } = entry;
    if (!clientId || !clientSecret || !xToken) {
        throw new Error(`Gateway do perfil ${source}[${JSON.stringify(key)}] incompleto: exige clientId, clientSecret e xToken.`);
    }

    return {
        clientId: String(clientId),
        clientSecret: String(clientSecret),
        xToken: String(xToken),
        authUrl: entry.authUrl || 'https://api.sankhya.com.br/authenticate',
        headerName: entry.tokenHeader || 'token',
        headerPrefix: entry.tokenPrefix || '',
        attach: attachMode(entry.attach),
        skewMs: Number(entry.skewMs || 15000),
        source: `${source}.${key}`,
        profile: context.profile || null,
    };
}
