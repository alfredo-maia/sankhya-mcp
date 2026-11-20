import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let dir: string;
  let users: UsersService;
  let auth: AuthService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-auth-'));
    process.env.PORTAL_DATA_DIR = dir;
    const store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    const jwt = new JwtService({
      secret: 'segredo-de-teste-bem-grande-1234',
      signOptions: { issuer: 'sankhya-mcp-portal' },
    });
    auth = new AuthService(users, jwt);
    await users.create({
      username: 'admin',
      password: 'admin-forte-123',
      role: 'admin',
    });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  it('login retorna token verificável com o payload certo', async () => {
    const res = await auth.login('admin', 'admin-forte-123');
    expect(res.tokenType).toBe('Bearer');
    expect(res.expiresIn).toBeGreaterThan(0);
    expect(res.user.username).toBe('admin');
    expect((res.user as any).passwordHash).toBeUndefined();

    const payload = await auth.verify(res.accessToken);
    expect(payload.username).toBe('admin');
    expect(payload.role).toBe('admin');
    expect(payload.sub).toBe(res.user.id);
  });

  it('login com senha errada lança Unauthorized', async () => {
    await expect(auth.login('admin', 'errada')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('verify rejeita token adulterado', async () => {
    const res = await auth.login('admin', 'admin-forte-123');
    const tampered = res.accessToken.slice(0, -2) + 'xy';
    await expect(auth.verify(tampered)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
