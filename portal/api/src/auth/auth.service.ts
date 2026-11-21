import {
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { toPublic, UserPublic } from '../users/user.types';
import { JwtPayload } from './jwt.types';

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number; // segundos
  user: UserPublic;
}

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  private readonly ttl = process.env.PORTAL_JWT_TTL || '12h';

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
  ) {}

  async login(username: string, password: string): Promise<LoginResult> {
    const user = await this.users.validateCredentials(username, password);
    if (!user) {
      throw new UnauthorizedException('credenciais inválidas');
    }
    const payload: JwtPayload = {
      sub: user.id,
      username: user.username,
      role: user.role,
    };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: this.ttl,
    });
    const decoded = this.jwt.decode(accessToken) as { exp?: number; iat?: number };
    const expiresIn =
      decoded?.exp && decoded?.iat ? decoded.exp - decoded.iat : 0;
    this.log.log(`login: ${user.username} (${user.role})`);
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn,
      user: toPublic(user),
    };
  }

  /** Verifica um token e devolve o payload; lança se inválido/expirado. */
  async verify(token: string): Promise<JwtPayload> {
    try {
      return await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('token inválido ou expirado');
    }
  }
}
