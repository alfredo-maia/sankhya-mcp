import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { ClientsService } from './clients.service';

describe('ClientsService', () => {
  let dir: string;
  let store: StoreService;
  let clients: ClientsService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-clients-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    clients = new ClientsService(store, new VaultService(), new VpnService(store));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  it('cria cliente legacy guardando só user/senha cifrados', async () => {
    const c = await clients.create({
      name: 'Perfumista',
      environment: 'producao',
      baseUrl: 'https://erp.cliente.com.br/mge/',
      apiType: 'legacy',
      erpUser: 'mcp',
      erpPassword: 's3nha',
    } as any);
    expect(c.apiType).toBe('legacy');
    expect(c.baseUrl).toBe('https://erp.cliente.com.br/mge'); // trailing slash removido
    expect(c.secretFields.sort()).toEqual(['erpPassword', 'erpUser']);

    // nada em claro no disco
    const raw = readFileSync(join(dir, 'client_secrets.json'), 'utf8');
    expect(raw).not.toContain('s3nha');
    expect(raw).toContain('v1:');
  });

  it('persiste relay (IDBTNACAO) e writeStrategy; update altera e limpa', async () => {
    const c = await clients.create({
      name: 'Social',
      environment: 'producao',
      baseUrl: 'https://erp.social.com.br/mge/',
      apiType: 'legacy',
      erpUser: 'sup',
      erpPassword: 'x',
      relayActionId: '1042',
      writeStrategy: 'relay',
    } as any);
    const rec = await clients.findRecord(c.id);
    expect(rec?.relayActionId).toBe('1042');
    expect(rec?.writeStrategy).toBe('relay');

    // update: troca estratégia e desliga o relay (string vazia)
    await clients.update(c.id, { writeStrategy: 'auto', relayActionId: '' } as any);
    const rec2 = await clients.findRecord(c.id);
    expect(rec2?.writeStrategy).toBe('auto');
    expect(rec2?.relayActionId).toBeNull();

    // update sem os campos mantém os existentes
    await clients.update(c.id, { name: 'Social 2' } as any);
    const rec3 = await clients.findRecord(c.id);
    expect(rec3?.writeStrategy).toBe('auto');
  });

  it('exige chaves do gateway quando apiType=gateway', async () => {
    await expect(
      clients.create({
        name: 'X',
        environment: 'prod',
        baseUrl: 'https://x.com',
        apiType: 'gateway',
        erpUser: 'u',
        erpPassword: 'p',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cria gateway e resolve segredos em claro (uso interno)', async () => {
    const c = await clients.create({
      name: 'Y',
      environment: 'prod',
      baseUrl: 'https://y.com',
      apiType: 'gateway',
      erpUser: 'u',
      erpPassword: 'p',
      gwClientId: 'cid',
      gwClientSecret: 'csecret',
      gwToken: 'xtoken',
    } as any);
    expect(c.secretFields).toContain('gwToken');
    const secrets = await clients.resolveSecrets(c.id);
    expect(secrets).toEqual({
      erpUser: 'u',
      erpPassword: 'p',
      gwClientId: 'cid',
      gwClientSecret: 'csecret',
      gwToken: 'xtoken',
    });
  });

  it('update rotaciona só os segredos enviados', async () => {
    const c = await clients.create({
      name: 'Z',
      environment: 'prod',
      baseUrl: 'https://z.com',
      apiType: 'legacy',
      erpUser: 'u',
      erpPassword: 'p',
    } as any);
    await clients.update(c.id, { erpPassword: 'nova' } as any);
    const s = await clients.resolveSecrets(c.id);
    expect(s.erpUser).toBe('u');
    expect(s.erpPassword).toBe('nova');
  });

  it('trocar apiType legacy->gateway exige o novo conjunto completo', async () => {
    const c = await clients.create({
      name: 'W',
      environment: 'prod',
      baseUrl: 'https://w.com',
      apiType: 'legacy',
      erpUser: 'u',
      erpPassword: 'p',
    } as any);
    await expect(
      clients.update(c.id, { apiType: 'gateway' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);

    const ok = await clients.update(c.id, {
      apiType: 'gateway',
      erpUser: 'u',
      erpPassword: 'p',
      gwClientId: 'cid',
      gwClientSecret: 'cs',
      gwToken: 'xt',
    } as any);
    expect(ok.apiType).toBe('gateway');
    expect(ok.secretFields).toContain('gwToken');
  });

  it('remove apaga metadado e segredos', async () => {
    const c = await clients.create({
      name: 'D',
      environment: 'prod',
      baseUrl: 'https://d.com',
      apiType: 'legacy',
      erpUser: 'u',
      erpPassword: 'p',
    } as any);
    await clients.remove(c.id);
    await expect(clients.findPublic(c.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(clients.resolveSecrets(c.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
