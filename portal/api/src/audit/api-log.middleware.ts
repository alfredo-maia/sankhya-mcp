import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { ApiLogService } from './api-log.service';
import { AuthService } from '../auth/auth.service';

// Rotas ignoradas (ruído sem valor forense).
const SKIP = new Set(['/health', '/favicon.ico']);

/**
 * Middleware global: registra TODA chamada HTTP ao portal-api no api_log.
 * Roda ANTES dos guards (ao contrário de um interceptor), então captura
 * também 401/403 (tentativas sem/for a de permissão) e 404 — o que mais
 * importa para segurança. Loga no evento 'finish' (status final real).
 * Identidade é best-effort pelo Bearer JWT; nunca grava corpo/segredos.
 */
@Injectable()
export class ApiLogMiddleware implements NestMiddleware {
  constructor(
    private readonly apiLog: ApiLogService,
    private readonly auth: AuthService,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    // originalUrl preserva o caminho completo; req.path é relativo ao mount do
    // middleware (vira '/'). Removemos a query string (pode conter code/token).
    const path = (req.originalUrl || req.url || '').split('?')[0];
    if (SKIP.has(path)) return next();

    const start = Date.now();
    let done = false;
    const finalize = () => {
      if (done) return;
      done = true;
      void this.persist(req, path, res.statusCode, Date.now() - start);
    };
    res.on('finish', finalize);
    res.on('close', finalize); // conexão abortada antes do finish
    next();
  }

  private async persist(
    req: Request,
    path: string,
    status: number,
    durationMs: number,
  ): Promise<void> {
    let userId: string | null = null;
    let role: string | null = null;
    const id = await this.tryDecode(req);
    if (id) {
      userId = id.sub;
      role = id.role;
    }
    await this.apiLog.log({
      method: req.method,
      path,
      status,
      durationMs,
      userId,
      role,
      ip: this.clientIp(req),
    });
  }

  private async tryDecode(
    req: Request,
  ): Promise<{ sub: string; role: string } | null> {
    const header =
      req.header('authorization') ?? req.header('Authorization') ?? '';
    if (!header.startsWith('Bearer ')) return null;
    const token = header.slice('Bearer '.length).trim();
    // tokens de agente/OAuth (smcp*) não são JWT do portal — não tenta.
    if (!token || token.startsWith('smcp')) return null;
    try {
      const payload = await this.auth.verify(token);
      return { sub: String(payload.sub), role: String((payload as any).role) };
    } catch {
      return null;
    }
  }

  private clientIp(req: Request): string | null {
    const fwd = req.header('x-forwarded-for');
    if (fwd) return fwd.split(',')[0].trim();
    return req.ip ?? req.socket?.remoteAddress ?? null;
  }
}
