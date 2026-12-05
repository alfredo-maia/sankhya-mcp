import { isIP } from 'net';

/**
 * Rede de um IP para comparar acessos: IPv4 por /24 e IPv6 por /48 (o tamanho que
 * um provedor costuma entregar a um cliente). IPv4 dentro de IPv6 (::ffff:a.b.c.d)
 * conta como IPv4. Devolve null para valor que não é IP.
 */
export function networkOf(ip: string | null | undefined): string | null {
  let v = String(ip ?? '').trim();
  if (!v) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  if (mapped) v = mapped[1];
  const kind = isIP(v);
  if (kind === 4) {
    const [a, b, c] = v.split('.');
    return `${a}.${b}.${c}.0/24`;
  }
  if (kind === 6) {
    const groups = expandV6(v);
    return `${groups.slice(0, 3).join(':')}::/48`;
  }
  return null;
}

function expandV6(v: string): string[] {
  const noZone = v.split('%')[0].toLowerCase();
  const [head, tail] = noZone.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const fill = noZone.includes('::') ? Array(8 - h.length - t.length).fill('0') : [];
  return [...h, ...fill, ...t].map((g) => (parseInt(g || '0', 16) || 0).toString(16));
}

/** IP de rede privada ou local (Docker, LAN, loopback): não é "rede nova" de ninguém. */
export function isPrivateIp(ip: string | null | undefined): boolean {
  let v = String(ip ?? '').trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  if (mapped) v = mapped[1];
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (isIP(v) === 6) {
    const low = v.toLowerCase();
    return low === '::1' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80');
  }
  return false;
}
