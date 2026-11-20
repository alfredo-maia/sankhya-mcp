import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ConflictException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-users-'));
    process.env.PORTAL_DATA_DIR = dir;
    delete process.env.PORTAL_ADMIN_USER;
    delete process.env.PORTAL_ADMIN_PASSWORD;
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  it('cria usuário e o lista sem o hash', async () => {
    const u = await users.create({
      username: 'Maria',
      password: 'senhaforte1',
      role: 'operador',
    });
    expect(u.username).toBe('maria'); // normalizado
    expect((u as any).passwordHash).toBeUndefined();
    const list = await users.list();
    expect(list).toHaveLength(1);
    expect((list[0] as any).passwordHash).toBeUndefined();
  });

  it('impede username duplicado', async () => {
    await users.create({ username: 'joao', password: 'senhaforte1' });
    await expect(
      users.create({ username: 'JOAO', password: 'outrasenha1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('valida credenciais corretas e rejeita erradas', async () => {
    await users.create({ username: 'ana', password: 'senhaforte1' });
    expect(await users.validateCredentials('ana', 'senhaforte1')).toBeTruthy();
    expect(await users.validateCredentials('ana', 'errada')).toBeNull();
    expect(await users.validateCredentials('naoexiste', 'x')).toBeNull();
  });

  it('usuário inativo não autentica', async () => {
    const u = await users.create({ username: 'bob', password: 'senhaforte1' });
    await users.setActive(u.id, false);
    expect(await users.validateCredentials('bob', 'senhaforte1')).toBeNull();
  });

  it('troca de senha invalida a antiga', async () => {
    const u = await users.create({ username: 'cris', password: 'senhaforte1' });
    await users.setPassword(u.id, 'novasenha2');
    expect(await users.validateCredentials('cris', 'senhaforte1')).toBeNull();
    expect(await users.validateCredentials('cris', 'novasenha2')).toBeTruthy();
  });

  it('rejeita senha curta e username inválido', async () => {
    await expect(
      users.create({ username: 'ok', password: 'curta' }),
    ).rejects.toThrow();
    await expect(
      users.create({ username: 'a', password: 'senhaforte1' }),
    ).rejects.toThrow();
  });

  it('semeia admin do ambiente quando o store está vazio', async () => {
    process.env.PORTAL_ADMIN_USER = 'root';
    process.env.PORTAL_ADMIN_PASSWORD = 'admin-forte-123';
    const fresh = new UsersService(store);
    await fresh.onModuleInit();
    const list = await fresh.list();
    expect(list).toHaveLength(1);
    expect(list[0].username).toBe('root');
    expect(list[0].role).toBe('admin');
  });
});
