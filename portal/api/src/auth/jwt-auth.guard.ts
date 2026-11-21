import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';

/**
 * Exige um Bearer JWT válido. Revalida que o usuário ainda existe e está ativo
 * (revogação imediata ao desativar), anexando o payload em `req.user`.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers['authorization'];
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Authorization: Bearer <token> ausente');
    }
    const token = header.slice('Bearer '.length).trim();
    const payload = await this.auth.verify(token);

    const user = await this.users.findById(payload.sub);
    if (!user || !user.active) {
      throw new UnauthorizedException('usuário inexistente ou inativo');
    }
    // usa o papel atual do registro (não o congelado no token)
    req.user = { sub: user.id, username: user.username, role: user.role };
    return true;
  }
}
