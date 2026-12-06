import { lookup as dnsLookup } from 'dns/promises';
import { isIP } from 'net';
import { request as httpsRequest } from 'https';

/**
 * Busca segura de uma URL informada pelo admin (site da empresa), contra SSRF:
 * - só https na porta 443;
 * - o nome é resolvido AQUI e todos os IPs precisam ser públicos; a conexão usa o IP
 *   já conferido (sem nova resolução: protege contra DNS rebinding);
 * - redirecionamento só manual, até 3, com as mesmas checagens;
 * - tempo e tamanho limitados; sem cookies nem credenciais.
 */
export class SafeFetchError extends Error {}

export interface SafeResponse {
  url: string;
  contentType: string;
  body: Buffer;
}

export interface SafeFetchDeps {
  resolve?: (host: string) => Promise<string[]>;
  /** Faz a requisição já com o IP fixado. Injetável nos testes. */
  get?: (url: URL, ip: string, opts: { timeoutMs: number; maxBytes: number }) => Promise<{ status: number; headers: Record<string, string>; body: Buffer }>;
}

/** IPv4/IPv6 que não são da internet pública (rede interna, loopback, reservados). */
export function isBlockedIp(ip: string): boolean {
  let v = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) v = mapped[1];
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (isIP(v) === 6) {
    return (
      v === '::' || v === '::1' ||
      v.startsWith('fc') || v.startsWith('fd') ||
      v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') ||
      v.startsWith('ff') || v.startsWith('64:ff9b') || v.startsWith('2001:db8')
    );
  }
  return true; // não é IP: bloqueia por segurança
}

/** Confere a URL (formato) antes de qualquer rede. */
export function assertSafeUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(String(raw).trim());
  } catch {
    throw new SafeFetchError('URL inválida.');
  }
  if (u.protocol !== 'https:') throw new SafeFetchError('Use um endereço https://.');
  if (u.port && u.port !== '443') throw new SafeFetchError('Só a porta padrão (443) é aceita.');
  if (u.username || u.password) throw new SafeFetchError('URL com usuário/senha não é aceita.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) throw new SafeFetchError('Informe o domínio do site, não um IP.');
  if (!/\./.test(host) || /\.(local|internal|lan|localhost)$/i.test(host) || host === 'localhost') {
    throw new SafeFetchError('Domínio interno não é aceito.');
  }
  return u;
}

const defaultResolve = async (host: string) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

const defaultGet: NonNullable<SafeFetchDeps['get']> = (url, ip, { timeoutMs, maxBytes }) =>
  new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: ip,
        servername: url.hostname, // SNI e verificação do certificado pelo nome
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { host: url.hostname, 'user-agent': 'Mozilla/5.0 (compatible; snkia-portal/1.0)', accept: '*/*' },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new SafeFetchError('Resposta grande demais.'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new SafeFetchError('O site demorou demais para responder.')));
    req.on('error', reject);
    req.end();
  });

export async function safeFetch(
  raw: string,
  opts: { timeoutMs?: number; maxBytes?: number } = {},
  deps: SafeFetchDeps = {},
): Promise<SafeResponse> {
  const resolve = deps.resolve ?? defaultResolve;
  const get = deps.get ?? defaultGet;
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxBytes = opts.maxBytes ?? 1024 * 1024;
  let url = assertSafeUrl(raw);
  for (let hop = 0; hop <= 3; hop++) {
    const ips = await resolve(url.hostname).catch(() => []);
    if (ips.length === 0) throw new SafeFetchError('Não foi possível encontrar o site (DNS).');
    if (ips.some(isBlockedIp)) throw new SafeFetchError('O site aponta para uma rede interna; não é permitido.');
    const res = await get(url, ips[0], { timeoutMs, maxBytes });
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      url = assertSafeUrl(new URL(res.headers.location, url).toString());
      continue;
    }
    if (res.status !== 200) throw new SafeFetchError(`O site respondeu ${res.status}.`);
    return { url: url.toString(), contentType: (res.headers['content-type'] || '').toLowerCase(), body: res.body };
  }
  throw new SafeFetchError('Redirecionamentos demais.');
}
