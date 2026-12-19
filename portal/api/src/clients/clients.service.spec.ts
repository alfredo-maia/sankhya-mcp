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
    clients = new ClientsService(store, new VaultService(), new VpnService(store, new VaultService()));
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

  it('persiste features no create; update altera; update com null limpa', async () => {
    const c = await clients.create({
      name: 'Social',
      environment: 'producao',
      baseUrl: 'https://erp.social.com.br/mge/',
      apiType: 'legacy',
      erpUser: 'sup',
      erpPassword: 'x',
      features: {
        knowledgeBase: { enabled: true },
        memory: {
          enabled: true,
          capture: true,
          team: false,
          briefing: true,
          limits: { retentionDays: 30, briefingMaxChars: 2000, recallLimit: 5 },
        },
      },
    } as any);
    const rec = await clients.findRecord(c.id);
    expect(rec?.features?.knowledgeBase?.enabled).toBe(true);
    expect(rec?.features?.memory?.enabled).toBe(true);
    expect(rec?.features?.memory?.capture).toBe(true);
    expect(rec?.features?.memory?.team).toBe(false);
    expect(rec?.features?.memory?.briefing).toBe(true);
    expect(rec?.features?.memory?.limits).toEqual({
      retentionDays: 30,
      briefingMaxChars: 2000,
      recallLimit: 5,
    });

    // update altera (substitui o bloco de features informado)
    await clients.update(c.id, {
      features: { knowledgeBase: { enabled: false }, memory: { enabled: false } },
    } as any);
    const rec2 = await clients.findRecord(c.id);
    expect(rec2?.features?.knowledgeBase?.enabled).toBe(false);
    expect(rec2?.features?.memory?.enabled).toBe(false);

    // update sem o campo mantém o existente
    await clients.update(c.id, { name: 'Social 2' } as any);
    const rec3 = await clients.findRecord(c.id);
    expect(rec3?.features?.memory?.enabled).toBe(false);

    // update com null limpa (tudo desligado)
    await clients.update(c.id, { features: null } as any);
    const rec4 = await clients.findRecord(c.id);
    expect(rec4?.features).toBeNull();
  });

  it('cliente sem features cadastradas resolve como null (tudo desligado)', async () => {
    const c = await clients.create({
      name: 'SemFeatures',
      environment: 'producao',
      baseUrl: 'https://erp.sf.com.br/mge',
      apiType: 'legacy',
      erpUser: 'u',
      erpPassword: 'p',
    } as any);
    expect((await clients.findRecord(c.id))?.features ?? null).toBeNull();
  });

  it('persiste databaseType; update troca, mantém quando ausente e limpa com null', async () => {
    const c = await clients.create({
      name: 'Mota',
      environment: 'producao',
      baseUrl: 'https://erp.mota.com.br/mge',
      apiType: 'legacy',
      erpUser: 'sup',
      erpPassword: 'x',
      databaseType: 'sqlserver',
    } as any);
    expect((await clients.findRecord(c.id))?.databaseType).toBe('sqlserver');
    await clients.update(c.id, { databaseType: 'oracle' } as any);
    expect((await clients.findRecord(c.id))?.databaseType).toBe('oracle');
    await clients.update(c.id, { name: 'Mota 2' } as any);
    expect((await clients.findRecord(c.id))?.databaseType).toBe('oracle');
    await clients.update(c.id, { databaseType: null } as any);
    expect((await clients.findRecord(c.id))?.databaseType).toBeNull();
  });

  it('persiste ativador (cache) e grava nós via write-back', async () => {
    const c = await clients.create({
      name: 'Social',
      environment: 'producao',
      baseUrl: 'https://erp.social.com.br/mge/',
      apiType: 'legacy',
      erpUser: 'sup',
      erpPassword: 'x',
      activator: {
        actionId: '1109',
        moduleId: '264',
        cluster: true,
        enabled: false,
      },
    } as any);
    const rec = await clients.findRecord(c.id);
    expect(rec?.activator?.actionId).toBe('1109');
    expect(rec?.activator?.moduleId).toBe('264');
    expect(rec?.activator?.masterEntity).toBe('DMEXE'); // default
    expect(rec?.activator?.attempts).toBe(2); // default
    expect(rec?.activator?.expectedNodes).toEqual([]);

    // write-back dos nós descobertos pelo REGISTER
    const saved = await clients.setActivatorNodes(c.id, ['10.0.0.1', '10.0.0.2', '10.0.0.1']);
    expect(saved).toEqual(['10.0.0.1', '10.0.0.2']); // dedup
    const rec2 = await clients.findRecord(c.id);
    expect(rec2?.activator?.expectedNodes).toEqual(['10.0.0.1', '10.0.0.2']);
    // mantém nós ao editar sem lista
    await clients.update(c.id, { activator: { actionId: '1109', moduleId: '264', cluster: true, enabled: true } } as any);
    const rec3 = await clients.findRecord(c.id);
    expect(rec3?.activator?.enabled).toBe(true);
    expect(rec3?.activator?.expectedNodes).toEqual(['10.0.0.1', '10.0.0.2']);
    // clusterInvalidation: grava e sobrevive a um save seguinte que não traz o campo
    await clients.update(c.id, { activator: { actionId: '1109', moduleId: '264', cluster: true, enabled: true, clusterInvalidation: 'internal' } } as any);
    expect((await clients.findRecord(c.id))?.activator?.clusterInvalidation).toBe('internal');
    await clients.update(c.id, { activator: { actionId: '1109', moduleId: '264', cluster: true, enabled: true } } as any);
    expect((await clients.findRecord(c.id))?.activator?.clusterInvalidation).toBe('internal');
  });

  it('write-back exige ativador cadastrado', async () => {
    const c = await clients.create({
      name: 'SemAtivador',
      environment: 'producao',
      baseUrl: 'https://erp.x.com.br/mge/',
      apiType: 'legacy',
      erpUser: 'u',
      erpPassword: 'p',
    } as any);
    await expect(clients.setActivatorNodes(c.id, ['10.0.0.1'])).rejects.toThrow();
  });

  it('exige chaves do gateway quando apiType=legacy_token', async () => {
    await expect(
      clients.create({
        name: 'X',
        environment: 'prod',
        baseUrl: 'https://x.com',
        apiType: 'legacy_token',
        erpUser: 'u',
        erpPassword: 'p',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cria legacy_token e resolve segredos em claro (uso interno)', async () => {
    const c = await clients.create({
      name: 'Y',
      environment: 'prod',
      baseUrl: 'https://y.com',
      apiType: 'legacy_token',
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

  it('gateway puro: sem URL, usuário e senha; grava o endereço do API Gateway', async () => {
    const c = await clients.create({
      name: 'SV',
      environment: 'producao',
      apiType: 'gateway',
      gwClientId: 'cid',
      gwClientSecret: 'csecret',
      gwToken: 'xtoken',
    } as any);
    expect(c.apiType).toBe('gateway');
    expect(c.baseUrl).toBe('https://api.sankhya.com.br');
    const secrets = await clients.resolveSecrets(c.id);
    // usuário e senha não são pedidos nem guardados: quem age é o usuário de integração
    expect(secrets).toEqual({ gwClientId: 'cid', gwClientSecret: 'csecret', gwToken: 'xtoken' });
  });

  it('gateway puro ignora URL e usuário enviados e exige as 3 chaves', async () => {
    const c = await clients.create({
      name: 'SV2',
      environment: 'producao',
      baseUrl: 'https://erp.interno/mge',
      apiType: 'gateway',
      erpUser: 'u',
      erpPassword: 'p',
      gwClientId: 'cid',
      gwClientSecret: 'cs',
      gwToken: 'xt',
    } as any);
    expect(c.baseUrl).toBe('https://api.sankhya.com.br');
    expect(await clients.resolveSecrets(c.id)).toEqual({ gwClientId: 'cid', gwClientSecret: 'cs', gwToken: 'xt' });
    await expect(
      clients.create({ name: 'SV3', environment: 'p', apiType: 'gateway', gwClientId: 'cid' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('modos legados continuam exigindo URL do ERP', async () => {
    await expect(
      clients.create({ name: 'L', environment: 'p', apiType: 'legacy', erpUser: 'u', erpPassword: 'p' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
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

  it('trocar apiType legacy->legacy_token exige o novo conjunto completo', async () => {
    const c = await clients.create({
      name: 'W',
      environment: 'prod',
      baseUrl: 'https://w.com',
      apiType: 'legacy',
      erpUser: 'u',
      erpPassword: 'p',
    } as any);
    await expect(
      clients.update(c.id, { apiType: 'legacy_token' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);

    const ok = await clients.update(c.id, {
      apiType: 'legacy_token',
      erpUser: 'u',
      erpPassword: 'p',
      gwClientId: 'cid',
      gwClientSecret: 'cs',
      gwToken: 'xt',
    } as any);
    expect(ok.apiType).toBe('legacy_token');
    expect(ok.baseUrl).toBe('https://w.com');
    expect(ok.secretFields).toContain('gwToken');
  });

  it('trocar gateway->legacy exige URL do ERP e usuário/senha; legacy->gateway descarta os dois', async () => {
    const c = await clients.create({
      name: 'G', environment: 'p', apiType: 'gateway', gwClientId: 'cid', gwClientSecret: 'cs', gwToken: 'xt',
    } as any);
    await expect(
      clients.update(c.id, { apiType: 'legacy', erpUser: 'u', erpPassword: 'p' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    const l = await clients.update(c.id, {
      apiType: 'legacy', baseUrl: 'https://erp.g.com/mge/', erpUser: 'u', erpPassword: 'p',
    } as any);
    expect(l.baseUrl).toBe('https://erp.g.com/mge');
    expect(await clients.resolveSecrets(c.id)).toEqual({ erpUser: 'u', erpPassword: 'p' });

    const g = await clients.update(c.id, {
      apiType: 'gateway', gwClientId: 'cid', gwClientSecret: 'cs', gwToken: 'xt',
    } as any);
    expect(g.baseUrl).toBe('https://api.sankhya.com.br');
    expect(await clients.resolveSecrets(c.id)).toEqual({ gwClientId: 'cid', gwClientSecret: 'cs', gwToken: 'xt' });
  });

  it('troca de modo sem as chaves do modo novo não grava nada (nem URL nem modo)', async () => {
    const c = await clients.create({
      name: 'N', environment: 'p', baseUrl: 'https://erp.n.com/mge', apiType: 'legacy', erpUser: 'u', erpPassword: 'p',
      vpnNetworkId: undefined,
    } as any);
    await expect(clients.update(c.id, { apiType: 'gateway' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(clients.update(c.id, { apiType: 'legacy_token' } as any)).rejects.toBeInstanceOf(BadRequestException);
    const after = await clients.findPublic(c.id);
    expect(after.apiType).toBe('legacy');
    expect(after.baseUrl).toBe('https://erp.n.com/mge');
    expect(await clients.resolveSecrets(c.id)).toEqual({ erpUser: 'u', erpPassword: 'p' });
  });

  it('modo legado recusa a URL do API Gateway', async () => {
    await expect(
      clients.create({ name: 'L', environment: 'p', baseUrl: 'https://api.sankhya.com.br', apiType: 'legacy', erpUser: 'u', erpPassword: 'p' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    const g = await clients.create({
      name: 'G2', environment: 'p', apiType: 'gateway', gwClientId: 'c', gwClientSecret: 's', gwToken: 't',
    } as any);
    await expect(
      clients.update(g.id, { apiType: 'legacy', baseUrl: 'https://api.sankhya.com.br/', erpUser: 'u', erpPassword: 'p' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect((await clients.findPublic(g.id)).apiType).toBe('gateway');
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

  it('locateButton recusa classe fora da whitelist e exige credenciais', async () => {
    await expect(
      clients.locateButton({ className: 'ClasseInventada' } as any),
    ).rejects.toThrow();
    // classe válida mas sem clientId nem credenciais inline -> erro de credenciais
    await expect(
      clients.locateButton({ className: 'McpRelayAction' } as any),
    ).rejects.toThrow();
  });
});
