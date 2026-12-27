// Prazo do login do agente: padrão de 12 horas (docs/specs/199-login-12-horas.md).
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from './oauth.service';
import { InternalService } from '../internal/internal.service';
import type { OauthTokenRecord } from './oauth.types';

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'a-very-long-pkce-code-verifier-value-1234567890';
const H = 3_600_000;

describe('Prazo do login do agente', () => {
  let dir: string;
  let store: StoreService;
  let clients: ClientsService;
  let oauth: OauthService;
  let internal: InternalService;
  let adminId: string;
  let livre: string; // sem prazo próprio
  let curta: string; // prazo de 2 h
  let oito: string; // escolheu 8 h
  let t0: number;
  let clock: jest.SpyInstance<number, []>;
  const at = (horas: number, ms = 0) => clock.mockReturnValue(t0 + horas * H + ms);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-prazo-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    const users = new UsersService(store);
    const vpn = new VpnService(store, new VaultService());
    const grants = new GrantsService(store);
    const audit = new AuditService(store);
    clients = new ClientsService(store, new VaultService(), vpn);
    oauth = new OauthService(store, grants, clients, audit);
    internal = new InternalService(new TokensService(store), users, grants, clients, vpn, audit, oauth);
    const empresa = async (name: string, sessionHours?: number) => {
      const c = await clients.create({
        name, environment: 'producao', baseUrl: 'https://erp.exemplo/mge', apiType: 'legacy_token',
        erpUser: 'mcp', erpPassword: 's3nha', gwClientId: 'cid', gwClientSecret: 'csec', gwToken: 'xtok',
      } as any);
      if (sessionHours) await clients.update(c.id, { features: { security: { sessionHours } } } as any);
      return c.id;
    };
    livre = await empresa('Livre');
    curta = await empresa('Curta', 2);
    oito = await empresa('Oito', 8);
    adminId = (await users.create({ username: 'admin', password: 'admin-forte1', role: 'admin' })).id;
    t0 = Date.now();
    clock = jest.spyOn(Date, 'now').mockReturnValue(t0);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  async function login(target: string | null) {
    const cid = String((await oauth.register({ client_name: 'Claude', redirect_uris: [REDIRECT] })).client_id);
    const reqId = await oauth.createAuthRequest({
      client_id: cid, redirect_uri: REDIRECT, response_type: 'code',
      code_challenge: createHash('sha256').update(VERIFIER, 'ascii').digest('base64url'),
      code_challenge_method: 'S256', scope: 'mcp',
    });
    const { redirectTo } = await oauth.decide(reqId, { sub: adminId, role: 'admin' }, target, true);
    return oauth.token({
      grant_type: 'authorization_code', code: new URL(redirectTo).searchParams.get('code'),
      code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: cid,
    });
  }
  const renovar = (rt: string) => oauth.token({ grant_type: 'refresh_token', refresh_token: rt });
  const nomes = async (access: string) => (await internal.myClients(undefined, access)).clients.map((c) => c.name).sort();

  it('login para várias empresas: vale 12 h, na sessão e na empresa sem prazo próprio', async () => {
    const entrada = await login(null);
    at(11.5);
    const ultimo = await renovar(entrada.refresh_token);
    expect(ultimo.expires_in).toBe(1800); // a renovação não passa do fim do login
    at(12, -1000);
    await expect(internal.check(undefined, ultimo.access_token)).resolves.toMatchObject({ ok: true });
    await expect(internal.resolveByOAuthForClient(ultimo.access_token, livre)).resolves.toMatchObject({ clientId: livre });
    expect(await nomes(ultimo.access_token)).toEqual(['Livre']);

    at(12, 1000);
    await expect(internal.check(undefined, ultimo.access_token)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(renovar(ultimo.refresh_token)).rejects.toMatchObject({
      response: { error: 'invalid_grant', error_description: expect.stringContaining('sessão expirou') },
    });
  });

  it('login de uma empresa sem prazo próprio: também 12 h', async () => {
    const entrada = await login(livre);
    at(11.5);
    const ultimo = await renovar(entrada.refresh_token);
    at(12, -1000);
    await expect(internal.resolveByOAuth(ultimo.access_token)).resolves.toMatchObject({ clientId: livre });
    at(12, 1000);
    await expect(internal.resolveByOAuth(ultimo.access_token)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(renovar(ultimo.refresh_token)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o prazo escolhido pela empresa continua valendo, mesmo menor que o padrão', async () => {
    const casos = [[curta, 2, ['Livre', 'Oito']], [oito, 8, ['Livre']]] as const;
    let amplo = await login(null);
    for (const [id, horas, restam] of casos) {
      at(horas, -1000);
      amplo = await renovar(amplo.refresh_token);
      await expect(internal.resolveByOAuthForClient(amplo.access_token, id)).resolves.toMatchObject({ clientId: id });
      at(horas, 1000);
      await expect(internal.resolveByOAuthForClient(amplo.access_token, id)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(await nomes(amplo.access_token)).toEqual(restam);
    }
    for (const [id, horas] of casos) {
      at(0);
      const preso = await login(id);
      at(horas, 1000);
      await expect(renovar(preso.refresh_token)).rejects.toMatchObject({
        response: { error_description: expect.stringContaining('sessão expirou') },
      });
    }
  });

  it('login aberto antes da mudança termina no prazo com que nasceu', async () => {
    const entrada = await login(null);
    const fim = new Date(t0 + 8 * H).toISOString();
    await store.mutate<OauthTokenRecord, true>('oauth_tokens', (rows) => ({
      rows: rows.map((r) => ({ ...r, sessionExpiresAt: fim, refreshExpiresAt: fim })), result: true,
    }));
    at(7.5);
    const ultimo = await renovar(entrada.refresh_token);
    expect(ultimo.expires_in).toBe(1800);
    at(8, 1000);
    expect(await oauth.verifyAccessToken(ultimo.access_token)).toBeNull();
    await expect(renovar(ultimo.refresh_token)).rejects.toBeInstanceOf(BadRequestException);
  });
});
