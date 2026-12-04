import type { Request } from 'express';

/**
 * IP de quem chamou. O portal só é alcançado pelo Caddy do host (porta ligada em
 * 127.0.0.1), que descarta X-Forwarded-For vindo de fora e acrescenta o IP real; por
 * isso o primeiro item do cabeçalho é confiável aqui.
 */
export function clientIp(req: Request): string | null {
  const fwd = req.header?.('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim() || null;
  return req.ip ?? req.socket?.remoteAddress ?? null;
}
