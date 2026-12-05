import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { AuditService } from '../audit/audit.service';
import { TokensService } from '../tokens/tokens.service';
import { AgentTokenRecord } from '../tokens/token.types';
import { AccessRiskService } from './access-risk.service';
import { isPrivateIp, networkOf } from './network';

describe('networkOf / isPrivateIp', () => {
  it('agrupa IPv4 por /24 e IPv6 por /48', () => {
    expect(networkOf('200.150.10.77')).toBe('200.150.10.0/24');
    expect(networkOf('::ffff:200.150.10.77')).toBe('200.150.10.0/24');
    expect(networkOf('2804:14c:5b81:9a00::1')).toBe('2804:14c:5b81::/48');
    expect(networkOf('2804:14c::1')).toBe('2804:14c:0::/48');
    expect(networkOf('não-é-ip')).toBeNull();
    expect(networkOf(null)).toBeNull();
  });
  it('reconhece redes privadas', () => {
    for (const ip of ['10.1.2.3', '172.16.7.6', '192.168.0.9', '127.0.0.1', '::1', 'fd00::1']) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ['72.60.51.181', '172.32.0.1', '2804:14c::1']) expect(isPrivateIp(ip)).toBe(false);
  });
});

describe('AccessRiskService (rede nova pede confirmação)', () => {
  let dir: string;
  let store: StoreService;
  let tokens: TokensService;
  let audit: AuditService;
  let risk: AccessRiskService;
  let token: AgentTokenRecord;
  const H = 3_600_000;
  const t0 = Date.parse('2026-12-05T12:00:00Z');

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-risk-'));
    process.env.PORTAL_DATA_DIR = dir;
    store = new StoreService();
    await store.onModuleInit();
    tokens = new TokensService(store);
    audit = new AuditService(store);
    risk = new AccessRiskService(store, audit, tokens);
    const created = await tokens.create({ userId: 'dono', name: 'notebook' });
    token = (await tokens.findById(created.token.id))!;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  const linkId = (url: string) => new URL(url).searchParams.get('confirmar_acesso')!;

  it('primeira rede passa sozinha; a mesma rede segue; rede nova pede o link', async () => {
    expect(await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0)).toEqual({ status: 'ok' });
    expect(await risk.evaluate({ token, clientIp: '200.150.10.99' }, t0 + H)).toEqual({ status: 'ok' });
    const v = await risk.evaluate({ token, clientIp: '177.20.30.40', userAgent: 'curl/8' }, t0 + 2 * H);
    expect(v.status).toBe('step_up');
    if (v.status !== 'step_up') return;
    expect(v.network).toBe('177.20.30.0/24');
    expect(v.confirmUrl).toMatch(/\/\?confirmar_acesso=/);
    // enquanto vale, repete o mesmo link (não gera um por chamada)
    const again = await risk.evaluate({ token, clientIp: '177.20.30.41' }, t0 + 2 * H + 60_000);
    expect(again).toMatchObject({ status: 'step_up', confirmUrl: v.confirmUrl });
    const steps = (await audit.recent(20)).filter((r) => r.action === 'access.step_up');
    expect(steps).toHaveLength(1);
  });

  it('rede interna (sem IP público) e token do WhatsApp não passam pelo risco', async () => {
    await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0);
    expect(await risk.evaluate({ token, clientIp: null }, t0)).toEqual({ status: 'ok' });
    expect(await risk.evaluate({ token, clientIp: '172.16.7.6' }, t0)).toEqual({ status: 'ok' });
    const wa = { ...token, purpose: 'whatsapp' as const };
    expect(await risk.evaluate({ token: wa, clientIp: '8.8.8.8' }, t0)).toEqual({ status: 'ok' });
  });

  it('dono aprova: a rede vale 30 dias; depois pede de novo', async () => {
    await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0);
    const v = await risk.evaluate({ token, clientIp: '177.20.30.40', userAgent: 'curl/8' }, t0);
    if (v.status !== 'step_up') throw new Error('esperava step_up');
    const id = linkId(v.confirmUrl);
    expect(await risk.view(id, 'dono', t0)).toMatchObject({ tokenName: 'notebook', network: '177.20.30.0/24', ip: '177.20.30.40', userAgent: 'curl/8', status: 'pending' });
    await risk.approve(id, 'dono', t0 + 60_000);
    expect(await risk.evaluate({ token, clientIp: '177.20.30.50' }, t0 + 29 * 86_400_000)).toEqual({ status: 'ok' });
    expect((await risk.evaluate({ token, clientIp: '177.20.30.50' }, t0 + 31 * 86_400_000)).status).toBe('step_up');
    // o link já foi usado
    await expect(risk.approve(id, 'dono', t0 + 120_000)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('link é do dono: outro usuário não vê nem decide; link expirado não vale', async () => {
    await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0);
    const v = await risk.evaluate({ token, clientIp: '177.20.30.40' }, t0);
    if (v.status !== 'step_up') throw new Error('esperava step_up');
    const id = linkId(v.confirmUrl);
    await expect(risk.view(id, 'intruso', t0)).rejects.toBeInstanceOf(NotFoundException);
    await expect(risk.approve(id, 'intruso', t0)).rejects.toBeInstanceOf(NotFoundException);
    expect((await risk.view(id, 'dono', t0 + 11 * 60_000)).status).toBe('expired');
    await expect(risk.approve(id, 'dono', t0 + 11 * 60_000)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('dono bloqueia: o token é revogado na hora', async () => {
    await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0);
    const v = await risk.evaluate({ token, clientIp: '177.20.30.40' }, t0);
    if (v.status !== 'step_up') throw new Error('esperava step_up');
    await risk.block(linkId(v.confirmUrl), 'dono', t0);
    expect((await tokens.findById(token.id))?.active).toBe(false);
    expect((await audit.recent(10)).some((r) => r.action === 'access.block')).toBe(true);
  });

  it('esquecer uma rede faz o próximo uso dela pedir confirmação', async () => {
    await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0);
    const [net] = await risk.networksOf(token.id, 'dono');
    expect(net).toMatchObject({ network: '200.150.10.0/24', approvedBy: 'auto' });
    await expect(risk.networksOf(token.id, 'intruso')).resolves.toEqual([]);
    await risk.forgetNetwork(net.id, 'dono', t0 + 1000);
    expect((await risk.evaluate({ token, clientIp: '200.150.10.7' }, t0 + 2000)).status).toBe('step_up');
  });
});
