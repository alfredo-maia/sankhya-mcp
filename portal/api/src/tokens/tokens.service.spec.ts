import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { TokensService } from './tokens.service';
import { parseToken } from './token.util';

describe('TokensService', () => {
  let dir: string;
  let tokens: TokensService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-tokens-'));
    process.env.PORTAL_DATA_DIR = dir;
    const store = new StoreService();
    await store.onModuleInit();
    tokens = new TokensService(store);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  it('cria token, devolve plaintext uma vez e guarda só o hash', async () => {
    const { token, plaintext } = await tokens.create({
      userId: 'u1',
      name: 'codex',
    });
    expect(plaintext.startsWith('smcp_')).toBe(true);
    expect(parseToken(plaintext)!.id).toBe(token.id);
    expect((token as any).secretHash).toBeUndefined();
    const list = await tokens.listByUser('u1');
    expect(list).toHaveLength(1);
    expect((list[0] as any).secretHash).toBeUndefined();
  });

  it('verifyAndTouch aceita o token correto e marca lastUsedAt', async () => {
    const { token, plaintext } = await tokens.create({ userId: 'u1', name: 't' });
    const rec = await tokens.verifyAndTouch(plaintext);
    expect(rec?.id).toBe(token.id);
    // segunda chamada já deve ter lastUsedAt preenchido no store
    await new Promise((r) => setTimeout(r, 20));
    const again = await tokens.verifyAndTouch(plaintext);
    expect(again).toBeTruthy();
    const list = await tokens.listByUser('u1');
    expect(list[0].lastUsedAt).toBeTruthy();
  });

  it('rejeita token adulterado, inexistente ou mal formado', async () => {
    const { plaintext } = await tokens.create({ userId: 'u1', name: 't' });
    expect(await tokens.verifyAndTouch(plaintext.slice(0, -3) + 'xyz')).toBeNull();
    expect(await tokens.verifyAndTouch('smcp_naoexiste_abc')).toBeNull();
    expect(await tokens.verifyAndTouch('lixo')).toBeNull();
  });

  it('token revogado não verifica mais', async () => {
    const { token, plaintext } = await tokens.create({ userId: 'u1', name: 't' });
    await tokens.revoke('u1', token.id);
    expect(await tokens.verifyAndTouch(plaintext)).toBeNull();
  });

  it('revoke de outro usuário falha', async () => {
    const { token } = await tokens.create({ userId: 'u1', name: 't' });
    await expect(tokens.revoke('u2', token.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('token expirado não verifica', async () => {
    // expira "ontem": força expiresInDays negativo via manipulação do registro
    const { plaintext, token } = await tokens.create({
      userId: 'u1',
      name: 't',
      expiresInDays: 1,
    });
    // reescreve expiresAt para o passado
    const store = new StoreService();
    await store.mutate<any, true>('agent_tokens', (rows) => {
      const idx = rows.findIndex((r: any) => r.id === token.id);
      rows[idx].expiresAt = new Date(Date.now() - 1000).toISOString();
      return { rows, result: true };
    });
    expect(await tokens.verifyAndTouch(plaintext)).toBeNull();
  });

  it('removeByUser apaga todos os tokens do usuário', async () => {
    await tokens.create({ userId: 'u1', name: 'a' });
    await tokens.create({ userId: 'u1', name: 'b' });
    await tokens.removeByUser('u1');
    expect(await tokens.listByUser('u1')).toHaveLength(0);
  });
});
