import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from '../oauth/oauth.service';
import { InternalService, sessionExpiredFor } from './internal.service';

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'a-very-long-pkce-code-verifier-value-1234567890';
const challenge = createHash('sha256').update(VERIFIER, 'ascii').digest('base64url');
const H = 3_600_000;

describe('Segurança de acesso por empresa (F4)', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let clients: ClientsService;
  let tokens: TokensService;
  let audit: AuditService;
  let oauth: OauthService;
  let internal: InternalService;
  let clientId: string;
  let adminId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-sec-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    clients = new ClientsService(store, new VaultService(), new VpnService(store, new VaultService()));
    const grants = new GrantsService(store);
    tokens = new TokensService(store);
    audit = new AuditService(store);
    oauth = new OauthService(store, grants, clients, audit);
    internal = new InternalService(tokens, users, grants, clients, new VpnService(store, new VaultService()), audit, oauth);
    const c = await clients.create({
      name: 'Perfumista', environment: 'producao', baseUrl: 'https://erp.com/mge', apiType: 'legacy_token',
      erpUser: 'mcp', erpPassword: 's3nha', gwClientId: 'cid', gwClientSecret: 'csec', gwToken: 'xtok',
    } as any);
    clientId = c.id;
    adminId = (await users.create({ username: 'admin', password: 'admin-forte1', role: 'admin' })).id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  const setSecurity = (security: Record<string, unknown>) =>
    clients.update(clientId, { features: { security } } as any);

  async function oauthLogin(target: string | null): Promise<string> {
    return (await oauthPair(target)).access_token;
  }

  async function oauthPair(target: string | null) {
    const cid = String((await oauth.register({ client_name: 'Claude', redirect_uris: [REDIRECT] })).client_id);
    const reqId = await oauth.createAuthRequest({
      client_id: cid, redirect_uri: REDIRECT, response_type: 'code',
      code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp',
    });
    const { redirectTo } = await oauth.decide(reqId, { sub: adminId, role: 'admin' }, target, true);
    const tok = await oauth.token({
      grant_type: 'authorization_code', code: new URL(redirectTo).searchParams.get('code'),
      code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: cid,
    });
    return tok;
  }

  it('"só login": token fixo é recusado com orientação; login (OAuth) e WhatsApp seguem', async () => {
    const fixed = (await tokens.create({ userId: adminId, name: 'cli' })).plaintext;
    const wa = (await tokens.create({ userId: adminId, name: 'wa', purpose: 'whatsapp' })).plaintext;
    await setSecurity({ oauthOnly: true });

    await expect(internal.resolve(fixed, clientId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(internal.resolve(fixed, clientId)).rejects.toThrow(/só aceita agentes conectados por login/);
    expect((await internal.myClients(fixed)).clients).toHaveLength(0);

    await expect(internal.resolve(wa, clientId)).resolves.toMatchObject({ clientId });
    const access = await oauthLogin(clientId);
    await expect(internal.resolveByOAuth(access)).resolves.toMatchObject({ clientId });

    const denied = (await audit.recent(20)).find((r) => r.detail?.includes('token fixo recusado'));
    expect(denied?.result).toBe('denied');
  });

  it('trava do Sankhya: ligada por padrão; a empresa desliga só no MCP normal, o WhatsApp segue travado', async () => {
    const fixed = (await tokens.create({ userId: adminId, name: 'cli' })).plaintext;
    const wa = (await tokens.create({ userId: adminId, name: 'wa', purpose: 'whatsapp' })).plaintext;
    expect((await internal.resolve(fixed, clientId)).erpPermissions).toBe(true);

    await setSecurity({ erpPermissions: false });
    expect((await clients.findRecord(clientId))!.features?.security?.erpPermissions).toBe(false);
    expect((await internal.resolve(fixed, clientId)).erpPermissions).toBe(false);
    expect((await internal.resolveByOAuth(await oauthLogin(clientId))).erpPermissions).toBe(false);
    expect((await internal.resolve(wa, clientId)).erpPermissions).toBe(true);

    // religar: o campo some e a trava volta
    await setSecurity({ erpPermissions: true });
    expect((await clients.findRecord(clientId))!.features?.security?.erpPermissions).toBeUndefined();
    expect((await internal.resolve(fixed, clientId)).erpPermissions).toBe(true);
  });

  it('Central de Certificações: desligada por padrão; observar chega ao gateway e não mexe na trava', async () => {
    const fixed = (await tokens.create({ userId: adminId, name: 'cli' })).plaintext;
    const modo = async () => (await internal.resolve(fixed, clientId)).features?.security?.centralCertificacao;
    expect(await modo()).toBeUndefined();
    await setSecurity({ centralCertificacao: 'observar' });
    expect(await modo()).toBe('observar');
    expect((await internal.resolve(fixed, clientId)).erpPermissions).toBe(true);
    await setSecurity({ centralCertificacao: 'aplicar' });
    expect(await modo()).toBe('aplicar');
    await setSecurity({ centralCertificacao: 'desligada' });
    expect(await modo()).toBeUndefined();
  });

  it('token amplo (todas as empresas) respeita o prazo menor de cada empresa', async () => {
    await setSecurity({ sessionHours: 2 });
    const t0 = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(t0);
    const pair = await oauthPair(null);
    clock.mockReturnValue(t0 + 50 * 60_000);
    await expect(internal.resolveByOAuthForClient(pair.access_token, clientId)).resolves.toMatchObject({ clientId });
    expect((await internal.myClients(undefined, pair.access_token)).clients).toHaveLength(1);

    // renova (sessão ampla = 12 h) e passa das 2 h da empresa: a empresa recusa e some da lista
    clock.mockReturnValue(t0 + 110 * 60_000);
    const renewed = await oauth.token({ grant_type: 'refresh_token', refresh_token: pair.refresh_token });
    clock.mockReturnValue(t0 + 2 * H + 1000);
    await expect(internal.resolveByOAuthForClient(renewed.access_token, clientId)).rejects.toBeInstanceOf(UnauthorizedException);
    expect((await internal.myClients(undefined, renewed.access_token)).clients).toHaveLength(0);
    expect(sessionExpiredFor(new Date(t0).toISOString(), null, t0 + 2 * H + 1000)).toBe(false); // padrão 12 h
  });

  it('check: credencial válida passa; revogada ou com sessão vencida dá 401', async () => {
    const created = await tokens.create({ userId: adminId, name: 'cli' });
    await expect(internal.check(created.plaintext)).resolves.toMatchObject({ ok: true });
    await tokens.revoke(adminId, created.token.id);
    await expect(internal.check(created.plaintext)).rejects.toBeInstanceOf(UnauthorizedException);

    const t0 = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(t0);
    const access = await oauthLogin(clientId);
    await expect(internal.check(undefined, access)).resolves.toMatchObject({ ok: true });
    clock.mockReturnValue(t0 + 12 * H + 1000);
    await expect(internal.check(undefined, access)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(internal.check()).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('token fixo do usuário vale no máximo 90 dias; o do WhatsApp segue o vínculo', async () => {
    const now = Date.now();
    const days = (iso: string | null) => (iso ? Math.round((Date.parse(iso) - now) / 86_400_000) : null);
    expect(days((await tokens.create({ userId: adminId, name: 'a' })).token.expiresAt)).toBe(90);
    expect(days((await tokens.create({ userId: adminId, name: 'b', expiresInDays: 3650 })).token.expiresAt)).toBe(90);
    expect(days((await tokens.create({ userId: adminId, name: 'c', expiresInDays: 7 })).token.expiresAt)).toBe(7);
    expect((await tokens.create({ userId: adminId, name: 'wa', purpose: 'whatsapp' })).token.expiresAt).toBeNull();
  });
});
