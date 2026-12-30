import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { GrantsService } from './grants.service';

describe('GrantsService', () => {
  let dir: string;
  let grants: GrantsService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-grants-'));
    process.env.PORTAL_DATA_DIR = dir;
    const store = new StoreService();
    await store.onModuleInit();
    grants = new GrantsService(store);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  it('upsert cria e depois atualiza o acesso (sem duplicar)', async () => {
    const a = await grants.upsert('u1', 'c1', 'read');
    expect(a.access).toBe('read');
    const b = await grants.upsert('u1', 'c1', 'write');
    expect(b.id).toBe(a.id);
    expect(b.access).toBe('write');
    expect(await grants.listByUser('u1')).toHaveLength(1);
  });

  it('accessOf retorna o acesso ou null', async () => {
    await grants.upsert('u1', 'c1', 'read');
    expect(await grants.accessOf('u1', 'c1')).toBe('read');
    expect(await grants.accessOf('u1', 'c2')).toBeNull();
  });

  it('remove por id e falha se inexistente', async () => {
    const g = await grants.upsert('u1', 'c1', 'read');
    await grants.remove(g.id);
    expect(await grants.listByUser('u1')).toHaveLength(0);
    await expect(grants.remove('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('cascatas por cliente e por usuário', async () => {
    await grants.upsert('u1', 'c1', 'read');
    await grants.upsert('u2', 'c1', 'write');
    await grants.upsert('u1', 'c2', 'read');
    await grants.removeByClient('c1');
    expect((await grants.gravadas()).filter((g) => g.clientId === 'c1')).toHaveLength(0);
    expect(await grants.listByUser('u1')).toHaveLength(1); // c2 ainda
    await grants.removeByUser('u1');
    expect(await grants.listByUser('u1')).toHaveLength(0);
  });
});
