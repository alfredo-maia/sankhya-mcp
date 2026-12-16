// Lê as linhas do openfortivpn e traduz em estado do túnel. Puro (sem I/O),
// para testar com os logs reais que já vimos na VPS.

const CERT_HINT = /--trusted-cert\s+([0-9a-f]{64})/i;

/**
 * Classifica uma linha do log. Devolve null se a linha não muda o estado, ou
 * { state, error?, iface?, certHint? }.
 */
export function classifyLine(line) {
    const s = String(line || '').trim();
    if (!s) return null;
    const iface = s.match(/Using interface (ppp\d+)/);
    if (iface) return { iface: iface[1] };
    if (/Tunnel is up and running/i.test(s)) return { state: 'up' };
    // Rota que o FortiGate mandou e que já existe no servidor (outra VPN):
    // o openfortivpn segue, mas sem ela. O agente trata como conflito.
    if (/Adding route table is incomplete|Could not set route to tunnel gateway/i.test(s)) {
        return { routeWarning: s.replace(/^(WARN|ERROR):\s*/, '') };
    }
    if (/Could not authenticate|login failed|Permission denied|authentication failed/i.test(s)) {
        return { state: 'auth_failed', error: 'Usuário ou senha da VPN recusados pelo gateway.' };
    }
    const hint = s.match(CERT_HINT);
    if (hint) {
        return {
            state: 'cert_mismatch',
            certHint: hint[1].toLowerCase(),
            error: `O certificado do gateway não confere com o cadastrado. Se você confia neste gateway, cadastre o certificado ${hint[1].toLowerCase()}.`,
        };
    }
    if (/Gateway certificate validation failed|certificate verify failed/i.test(s)) {
        return { state: 'cert_mismatch', error: 'O certificado do gateway não pôde ser validado.' };
    }
    if (/connect: (Operation timed out|Connection refused|No route to host|Network is unreachable)|Could not resolve|Name or service not known|Temporary failure in name resolution/i.test(s)) {
        return { state: 'unreachable', error: `Gateway da VPN não responde (${s.replace(/^ERROR:\s*/, '')}).` };
    }
    if (/handshake failure|SSL_connect/i.test(s)) {
        return { state: 'error', error: `Falha no TLS com o gateway (${s.replace(/^ERROR:\s*/, '')}).` };
    }
    if (/^ERROR:/.test(s) && !/Could not log out|Closed connection/i.test(s)) {
        return { state: 'error', error: s.replace(/^ERROR:\s*/, '') };
    }
    return null;
}

/** Monta o arquivo de configuração do openfortivpn (sem DNS do túnel). */
export function buildConfig(d) {
    const lines = [
        `host = ${d.host}`,
        `port = ${d.port}`,
        `username = ${d.username}`,
        `password = ${d.password}`,
        // As rotas vêm do FortiGate; DNS do túnel não mexe no servidor.
        'set-routes = 1',
        'set-dns = 0',
        'pppd-use-peerdns = 0',
    ];
    if (d.trustedCert) lines.push(`trusted-cert = ${d.trustedCert}`);
    for (const l of lines) {
        if (/[\r\n]/.test(l)) throw new Error('valor de configuração da VPN com quebra de linha');
    }
    return lines.join('\n') + '\n';
}

/** Backoff de reconexão: 5 s, 10 s, 20 s ... até 15 min. */
export function backoffMs(attempt) {
    return Math.min(5000 * 2 ** Math.max(0, attempt - 1), 15 * 60 * 1000);
}

/** Depois de quantas recusas de senha seguidas o agente para de tentar. */
export const MAX_AUTH_FAILS = 3;

/**
 * Rotas que o FortiGate mandou, a partir de `ip -4 route show dev pppN`.
 * Rota de host vem sem máscara (vira /32); a rota do par ponto a ponto
 * (proto kernel) não é rede do cliente e fica de fora.
 */
export function parseRoutes(stdout) {
    return String(stdout || '').split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/\bproto kernel\b/.test(l))
        .map((l) => l.split(/\s+/)[0])
        .filter((r) => /^\d+\.\d+\.\d+\.\d+(\/\d+)?$/.test(r))
        .map((r) => (r.includes('/') ? r : `${r}/32`));
}

function ipToInt(ip) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

function cidrRange(cidr) {
    const [net, b] = String(cidr).split('/');
    const bits = b === undefined ? 32 : Number(b);
    const n = ipToInt(net);
    if (n === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return null;
    const size = 2 ** (32 - bits);
    const start = bits === 0 ? 0 : (n & ((0xffffffff << (32 - bits)) >>> 0)) >>> 0;
    return [start, start + size - 1];
}

/** True se duas faixas IPv4 (CIDR) compartilham algum endereço. */
export function cidrsOverlap(a, b) {
    const ra = cidrRange(a);
    const rb = cidrRange(b);
    return !!(ra && rb && ra[0] <= rb[1] && rb[0] <= ra[1]);
}

/**
 * Primeira sobreposição entre as rotas de um túnel novo e as dos túneis já
 * conectados: { route, other, otherRoute } ou null.
 */
export function findRouteConflict(routes, others) {
    for (const o of others) {
        for (const r of routes) {
            for (const or of o.routes) {
                if (cidrsOverlap(r, or)) return { route: r, other: o.label, otherRoute: or };
            }
        }
    }
    return null;
}
