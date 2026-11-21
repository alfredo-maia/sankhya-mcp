import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { Request } from 'express';

/**
 * Protege a API interna (consumida pelo http-server do MCP) com uma chave de
 * serviço compartilhada em `PORTAL_INTERNAL_KEY`. Sem chave configurada, nega
 * tudo (default seguro).
 */
@Injectable()
export class InternalGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const expected = process.env.PORTAL_INTERNAL_KEY;
    if (!expected || expected.length < 16) {
      throw new ServiceUnavailableException(
        'API interna não configurada (defina PORTAL_INTERNAL_KEY com >=16 chars).',
      );
    }
    const req = ctx.switchToHttp().getRequest<Request>();
    const got = req.headers['x-internal-key'];
    const provided = Array.isArray(got) ? got[0] : got;
    if (!provided) throw new UnauthorizedException('X-Internal-Key ausente');

    const a = Buffer.from(String(provided), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('X-Internal-Key inválida');
    }
    return true;
  }
}
