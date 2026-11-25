import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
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

describe('VpnService', () => {
  let dir: string;
  let store: StoreService;
  let vpn: VpnService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-vpn-'));
    process.env.PORTAL_DATA_DIR = dir;
    store = new StoreService();
    await store.onModuleInit();
    vpn = new VpnService(store);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  it('cria e lista rede VPN; status unknown sem probeTarget', async () => {
    const r = await vpn.create({
      label: 'social-lan',
      type: 'fortinet-ssl',
      gateway: 'vpn.exemplo.com.br:443',
      subnets: ['192.168.100.0/24'],
    });
    expect(r.id).toBeTruthy();
    expect(r.active).toBe(true);
    expect(await vpn.statusOf(r)).toBe('unknown');
    const all = await vpn.list();
    expect(all).toHaveLength(1);
    const pub = await vpn.listPublicWithStatus();
    expect(pub[0].status).toBe('unknown');
    expect(Date.parse(pub[0].checkedAt!)).not.toBeNaN();
  });

  it('acha a rede pelo baseUrl (subnet)', async () => {
    await vpn.create({
      label: 'social-lan',
      type: 'fortinet-ssl',
      gateway: 'vpn.exemplo.com.br:443',
      subnets: ['192.168.100.0/24'],
    });
    const found = await vpn.requiredForBaseUrl('http://192.168.100.92:8180/mge/');
    expect(found?.label).toBe('social-lan');
    const none = await vpn.requiredForBaseUrl('https://api.exemplo.com.br:8180/mge/');
    expect(none).toBeUndefined();
  });

  it('bloqueia subnets que sobrepõem outra rede (roteamento do host)', async () => {
    await vpn.create({
      label: 'social-lan',
      type: 'fortinet-ssl',
      gateway: 'vpn.exemplo.com.br:443',
      subnets: ['192.168.100.0/24'],
    });
    // faixa idêntica → colisão
    await expect(
      vpn.create({
        label: 'outro',
        type: 'fortinet-ssl',
        gateway: 'vpn2.exemplo.com.br:443',
        subnets: ['192.168.100.0/24'],
      }),
    ).rejects.toThrow(BadRequestException);
    // faixa contida (mais específica) também colide
    await expect(
      vpn.create({
        label: 'outro2',
        type: 'fortinet-ssl',
        gateway: 'vpn3.exemplo.com.br:443',
        subnets: ['192.168.100.128/25'],
      }),
    ).rejects.toThrow(BadRequestException);
    // faixa distinta → permitido
    const ok = await vpn.create({
      label: 'cliente-x',
      type: 'fortinet-ssl',
      gateway: 'vpnx.exemplo.com.br:443',
      subnets: ['10.20.0.0/24'],
    });
    expect(ok.id).toBeTruthy();
  });

  it('rejeita gateway, subnet e probeTarget inválidos', async () => {
    const base = {
      label: 'x',
      type: 'fortinet-ssl' as const,
      gateway: 'vpn:443',
      subnets: ['192.168.100.0/24'],
    };
    await expect(vpn.create({ ...base, gateway: 'semporta' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(vpn.create({ ...base, subnets: ['192.168.100.0'] })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      vpn.create({ ...base, probeTarget: 'host-sem-porta' }),
    ).rejects.toThrow(BadRequestException);
  });
});
