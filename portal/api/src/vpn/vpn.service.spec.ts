import { VaultService } from '../vault/vault.service';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VpnService } from './vpn.service';
import { ipInCidr, hostOf, networkCoversHost } from './vpn.types';

describe('vpn.types (CIDR/host)', () => {
  it('casa IP dentro e fora da subnet', () => {
    expect(ipInCidr('192.168.100.92', '192.168.100.0/24')).toBe(true);
    expect(ipInCidr('192.168.101.1', '192.168.100.0/24')).toBe(false);
    expect(ipInCidr('10.0.0.5', '10.0.0.0/8')).toBe(true);
  });
  it('extrai host de URL e de host:porta', () => {
    expect(hostOf('http://192.168.100.92:8180/mge/')).toBe('192.168.100.92');
    expect(hostOf('192.168.100.92:8180')).toBe('192.168.100.92');
    expect(hostOf('https://api.exemplo.com.br:8443')).toBe('api.exemplo.com.br');
  });
  it('networkCoversHost usa o conjunto de subnets', () => {
    const net: any = { subnets: ['192.168.100.0/24', '192.168.101.0/24'] };
    expect(networkCoversHost(net, '192.168.101.9')).toBe(true);
    expect(networkCoversHost(net, '172.16.0.1')).toBe(false);
  });
});

describe('VpnService (várias VPNs conectadas)', () => {
  let dir: string;
  let store: StoreService;
  let vpn: VpnService;

  const base = {
    label: 'social-lan',
    type: 'fortinet-ssl' as const,
    gateway: 'vpn.exemplo.com.br:443',
  };
  const cred = { username: 'usuario-vpn', password: 'senha-secreta' };
  const CERT = 'fe4b7135e81b70c8fe6ff93209abb15db02cec927603a7a4b0fcf0160511d5c9';

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-vpn-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    vpn = new VpnService(store, new VaultService());
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  it('cria sem rede interna; começa inativa e sem credencial', async () => {
    const r = await vpn.create(base);
    expect(r.subnets).toEqual([]);
    expect(await vpn.statusOf(r)).toBe('inactive');
    const [pub] = await vpn.listPublicWithStatus();
    expect(pub.hasCredential).toBe(false);
    expect(pub.isActive).toBe(false);
    expect(pub.status).toBe('inactive');
  });

  it('guarda a senha cifrada e nunca a devolve na visão pública', async () => {
    await vpn.create({ ...base, ...cred, trustedCert: CERT.toUpperCase() });
    const raw = JSON.stringify(await store.readAll('vpn_secrets'));
    expect(raw).not.toContain('senha-secreta');
    expect(raw).not.toContain('usuario-vpn');
    const pub = JSON.stringify(await vpn.listPublicWithStatus());
    expect(pub).not.toContain('senha-secreta');
    expect(JSON.parse(pub)[0].hasCredential).toBe(true);
  });

  it('editar sem senha mantém a senha salva', async () => {
    const r = await vpn.create({ ...base, ...cred });
    await vpn.update(r.id, { label: 'novo-nome', password: '' });
    await vpn.test(r.id, 0);
    const [d] = await vpn.desiredForAgent();
    expect(d?.password).toBe('senha-secreta');
    expect(d?.label).toBe('novo-nome');
  });

  it('Testar exige credencial e rede habilitada', async () => {
    const r = await vpn.create(base);
    await expect(vpn.test(r.id, 0)).rejects.toThrow(BadRequestException);
    await expect(vpn.test('nao-existe', 0)).rejects.toThrow(NotFoundException);
    await vpn.update(r.id, { ...cred, active: false });
    await expect(vpn.test(r.id, 0)).rejects.toThrow(BadRequestException);
  });

  it('Testar outra rede não derruba a que já está conectada', async () => {
    const a = await vpn.create({ ...base, ...cred });
    const b = await vpn.create({ ...base, label: 'vpn-nova', gateway: '177.10.144.210:4433', ...cred });
    await vpn.test(a.id, 0);
    await vpn.reportFromAgent({ networkId: a.id, state: 'up', routes: ['192.168.100.0/24'] });
    await vpn.test(b.id, 0);
    const d = await vpn.desiredForAgent();
    expect(d.map((x) => x.networkId).sort()).toEqual([a.id, b.id].sort());
    expect(d.find((x) => x.networkId === b.id)).toMatchObject({ host: '177.10.144.210', port: 4433 });
    const pub = await vpn.listPublicWithStatus();
    expect(pub.filter((p) => p.isActive)).toHaveLength(2);
    expect(pub.find((p) => p.id === a.id)?.status).toBe('up');
    expect(pub.find((p) => p.id === b.id)?.status).toBe('unknown');
  });

  it('Desconectar uma rede mantém as outras', async () => {
    const a = await vpn.create({ ...base, ...cred });
    const b = await vpn.create({ ...base, label: 'b', ...cred });
    await vpn.test(a.id, 0);
    await vpn.test(b.id, 0);
    await vpn.disconnect(a.id);
    expect((await vpn.desiredForAgent()).map((x) => x.networkId)).toEqual([b.id]);
    expect(await vpn.statusOf(a)).toBe('inactive');
    await expect(vpn.disconnect('nao-existe')).rejects.toThrow(NotFoundException);
  });

  it('conflito de rotas relatado pelo agente aparece como falha', async () => {
    const r = await vpn.create({ ...base, ...cred });
    const pending = vpn.test(r.id, 5000);
    await new Promise((res) => setTimeout(res, 50));
    await vpn.reportFromAgent({ networkId: r.id, state: 'route_conflict', lastError: 'Rotas em conflito com "social"' });
    const res = await pending;
    expect(res).toMatchObject({ ok: false, status: 'down', tunnelState: 'route_conflict' });
  });

  it('lê o estado gravado no formato antigo (uma VPN por vez)', async () => {
    const r = await vpn.create({ ...base, ...cred });
    const now = new Date().toISOString();
    await store.mutate('vpn_state', () => ({
      rows: [{ id: 'singleton', activeNetworkId: r.id, requestedAt: now,
        agent: { networkId: r.id, state: 'up', lastError: null, routes: ['10.0.0.0/24'], connectedAt: now, reportedAt: now } }],
      result: true,
    }));
    expect((await vpn.desiredForAgent()).map((x) => x.networkId)).toEqual([r.id]);
    expect(await vpn.statusOf(r)).toBe('up');
  });

  it('Testar espera o relato do agente e devolve as rotas', async () => {
    const r = await vpn.create({ ...base, ...cred });
    const pending = vpn.test(r.id, 5000);
    await new Promise((res) => setTimeout(res, 50));
    await vpn.reportFromAgent({ networkId: r.id, state: 'connecting' });
    await vpn.reportFromAgent({
      networkId: r.id,
      state: 'up',
      routes: ['192.168.100.0/24'],
      connectedAt: new Date().toISOString(),
    });
    const res = await pending;
    expect(res).toMatchObject({ ok: true, status: 'up', tunnelState: 'up', routes: ['192.168.100.0/24'] });
    expect(res.waitedMs).toBeLessThan(5000);
  });

  it('Testar devolve a falha do agente (senha errada)', async () => {
    const r = await vpn.create({ ...base, ...cred });
    const pending = vpn.test(r.id, 5000);
    await new Promise((res) => setTimeout(res, 50));
    await vpn.reportFromAgent({ networkId: r.id, state: 'auth_failed', lastError: 'Could not authenticate to gateway' });
    const res = await pending;
    expect(res).toMatchObject({ ok: false, status: 'down', tunnelState: 'auth_failed' });
    expect(res.lastError).toContain('authenticate');
  });

  it('sem relato do agente, Testar avisa que o vpn-agent não respondeu', async () => {
    const r = await vpn.create({ ...base, ...cred });
    const res = await vpn.test(r.id, 0);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('unknown');
    expect(res.lastError).toContain('vpn-agent');
  });

  it('relato de rede inativa é ignorado', async () => {
    const a = await vpn.create({ ...base, ...cred });
    const b = await vpn.create({ ...base, label: 'b', ...cred });
    await vpn.test(b.id, 0);
    await vpn.reportFromAgent({ networkId: a.id, state: 'up' });
    expect(await vpn.statusOf(a)).toBe('inactive');
    expect(await vpn.statusOf(b)).toBe('unknown');
  });

  it('Desconectar, desabilitar ou apagar a ativa zera a rede desejada', async () => {
    const r = await vpn.create({ ...base, ...cred });
    await vpn.test(r.id, 0);
    await vpn.disconnect();
    expect(await vpn.desiredForAgent()).toEqual([]);
    await vpn.test(r.id, 0);
    await vpn.update(r.id, { active: false });
    expect(await vpn.desiredForAgent()).toEqual([]);
    await vpn.update(r.id, { active: true });
    await vpn.test(r.id, 0);
    await vpn.remove(r.id);
    expect(await vpn.desiredForAgent()).toEqual([]);
    expect(await store.readAll('vpn_secrets')).toHaveLength(0);
  });

  it('permite redes com a mesma faixa (não há mais rota fixa por faixa)', async () => {
    await vpn.create({ ...base, subnets: ['192.168.100.0/24'] });
    const b = await vpn.create({ ...base, label: 'outro', subnets: ['192.168.100.0/24'] });
    expect(b.id).toBeTruthy();
  });

  it('rejeita gateway, subnet, probeTarget e certificado inválidos', async () => {
    await expect(vpn.create({ ...base, gateway: 'semporta' })).rejects.toThrow(BadRequestException);
    await expect(vpn.create({ ...base, subnets: ['192.168.100.0'] })).rejects.toThrow(BadRequestException);
    await expect(vpn.create({ ...base, probeTarget: 'host-sem-porta' })).rejects.toThrow(BadRequestException);
    await expect(vpn.create({ ...base, trustedCert: 'abc' })).rejects.toThrow(BadRequestException);
  });
});
