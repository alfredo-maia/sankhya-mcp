import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { GrantsService } from '../grants/grants.service';
import { OauthService } from './oauth.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import { OauthTokenRecord } from './oauth.types';

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function challengeOf(verifier: string): string {
  return b64url(createHash('sha256').update(verifier, 'ascii').digest());
}
function codeFromRedirect(redirectTo: string): string | null {
  return new URL(redirectTo).searchParams.get('code');
}

const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const VERIFIER = 'a-very-long-pkce-code-verifier-value-1234567890';

describe('OauthService', () => {
  let dir: string;
  let store: StoreService;
  let grants: GrantsService;
  let oauth: OauthService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-oauth-'));
    process.env.PORTAL_DATA_DIR = dir;
    store = new StoreService();
    await store.onModuleInit();
    grants = new GrantsService(store);
    oauth = new OauthService(store, grants);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  async function registerClient(): Promise<string> {
    const r = await oauth.register({
      client_name: 'ChatGPT',
      redirect_uris: [REDIRECT],
    });
    return String(r.client_id);
  }

  async function authReq(clientId: string, verifier = VERIFIER): Promise<string> {
    return oauth.createAuthRequest({
      client_id: clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: challengeOf(verifier),
      code_challenge_method: 'S256',
      scope: 'mcp',
      state: 'xyz',
    });
  }

  it('fluxo completo: register → authorize → consent → token → verify', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);

    const pending = await oauth.getPending(reqId);
    expect(pending.clientName).toBe('ChatGPT');

    const { redirectTo } = await oauth.decide(
      reqId,
      { sub: 'user-1', role: 'admin' },
      'client-abc',
      true,
    );
    expect(redirectTo).toContain('state=xyz');
    const code = codeFromRedirect(redirectTo)!;
    expect(code).toBeTruthy();

    const tok = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    });
    expect(tok.access_token.startsWith('smcpoauth_')).toBe(true);
    expect(tok.refresh_token.startsWith('smcpoauthr_')).toBe(true);
    expect(tok.token_type).toBe('Bearer');

    const id = await oauth.verifyAccessToken(tok.access_token);
    expect(id).toEqual({
      userId: 'user-1',
      clientId: 'client-abc',
      tokenId: expect.any(String),
      sessionStartedAt: expect.any(String),
      maxAccess: null,
    });
  });

  it('escopo amplo (allClients): admin → token com clientId null', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(
      reqId,
      { sub: 'admin-1', role: 'admin' },
      null, // "todos os meus clientes"
      true,
    );
    const code = codeFromRedirect(redirectTo)!;
    const tok = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    });
    const id = await oauth.verifyAccessToken(tok.access_token);
    expect(id).toEqual({
      userId: 'admin-1',
      clientId: null,
      tokenId: expect.any(String),
      sessionStartedAt: expect.any(String),
      maxAccess: null,
    });
  });

  it('escopo amplo: operador SEM nenhuma concessão → Forbidden', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    await expect(
      oauth.decide(reqId, { sub: 'op-sem-grant', role: 'operador' }, null, true),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('escopo amplo: operador COM ≥1 concessão → emite token null', async () => {
    await grants.upsert('op-com-grant', 'cliente-x', 'read');
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(
      reqId,
      { sub: 'op-com-grant', role: 'operador' },
      null,
      true,
    );
    const code = codeFromRedirect(redirectTo)!;
    const tok = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    });
    const id = await oauth.verifyAccessToken(tok.access_token);
    expect(id?.clientId).toBeNull();
  });

  it('alvo vazio (nem cliente, nem amplo) → invalid_request', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    await expect(
      oauth.decide(reqId, { sub: 'admin-2', role: 'admin' }, '', true),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PKCE inválido → invalid_grant', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(
      reqId,
      { sub: 'u', role: 'admin' },
      'c',
      true,
    );
    const code = codeFromRedirect(redirectTo)!;
    await expect(
      oauth.token({
        grant_type: 'authorization_code',
        code,
        code_verifier: 'verifier-errado',
        redirect_uri: REDIRECT,
        client_id: clientId,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('code é single-use', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(reqId, { sub: 'u', role: 'admin' }, 'c', true);
    const code = codeFromRedirect(redirectTo)!;
    const body = {
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    };
    await oauth.token(body);
    await expect(oauth.token(body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('negar consentimento → redirect com error=access_denied e sem code', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(reqId, { sub: 'u', role: 'admin' }, 'c', false);
    expect(redirectTo).toContain('error=access_denied');
    expect(codeFromRedirect(redirectTo)).toBeNull();
  });

  it('operador sem concessão não pode autorizar o cliente', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    await expect(
      oauth.decide(reqId, { sub: 'op-1', role: 'operador' }, 'client-sem-grant', true),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refresh_token rotaciona e emite novo access válido', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(reqId, { sub: 'u', role: 'admin' }, 'c', true);
    const code = codeFromRedirect(redirectTo)!;
    const first = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    });

    const refreshed = await oauth.token({
      grant_type: 'refresh_token',
      refresh_token: first.refresh_token,
    });
    expect(refreshed.access_token).not.toBe(first.access_token);
    expect(await oauth.verifyAccessToken(refreshed.access_token)).toBeTruthy();
    // o access antigo continua válido até expirar (rotação só do refresh/registro),
    // mas o registro antigo foi desativado → o access antigo não valida mais.
    expect(await oauth.verifyAccessToken(first.access_token)).toBeNull();
  });

  it('teto de leitura no consentimento sobrevive ao code e ao refresh', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(
      reqId,
      { sub: 'u', role: 'admin' },
      'c',
      true,
      'read',
    );
    const first = await oauth.token({
      grant_type: 'authorization_code',
      code: codeFromRedirect(redirectTo)!,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    });
    expect((await oauth.verifyAccessToken(first.access_token))?.maxAccess).toBe('read');
    const refreshed = await oauth.token({
      grant_type: 'refresh_token',
      refresh_token: first.refresh_token,
    });
    expect((await oauth.verifyAccessToken(refreshed.access_token))?.maxAccess).toBe('read');
  });

  it('sem teto no consentimento → maxAccess null (segue a concessão)', async () => {
    const clientId = await registerClient();
    const reqId = await authReq(clientId);
    const { redirectTo } = await oauth.decide(reqId, { sub: 'u', role: 'admin' }, 'c', true);
    const t = await oauth.token({
      grant_type: 'authorization_code',
      code: codeFromRedirect(redirectTo)!,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: clientId,
    });
    expect((await oauth.verifyAccessToken(t.access_token))?.maxAccess).toBeNull();
  });

  it('client_id desconhecido no authorize → invalid_client', async () => {
    await expect(authReq('nao-registrado')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('metadata expõe endpoints e PKCE S256', () => {
    const m = oauth.metadata('https://portal.example');
    expect(m.authorization_endpoint).toBe('https://portal.example/oauth/authorize');
    expect(m.token_endpoint).toBe('https://portal.example/oauth/token');
    expect(m.code_challenge_methods_supported).toEqual(['S256']);
  });

  // ───────────── F4: sessão com prazo, reuso de refresh, revogação ─────────────
  describe('sessão de login (F4)', () => {
    const H = 3_600_000;
    let audit: AuditService;
    let t0: number;
    let clock: jest.SpyInstance<number, []>;
    const at = (ms: number) => clock.mockReturnValue(t0 + ms);

    async function login(svc: OauthService, target: string | null = 'c') {
      const cid = String((await svc.register({ client_name: 'Claude', redirect_uris: [REDIRECT] })).client_id);
      const reqId = await svc.createAuthRequest({
        client_id: cid, redirect_uri: REDIRECT, response_type: 'code',
        code_challenge: challengeOf(VERIFIER), code_challenge_method: 'S256', scope: 'mcp',
      });
      const { redirectTo } = await svc.decide(reqId, { sub: 'u', role: 'admin' }, target, true);
      return svc.token({
        grant_type: 'authorization_code', code: codeFromRedirect(redirectTo)!,
        code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: cid,
      });
    }
    const refresh = (svc: OauthService, rt: string) => svc.token({ grant_type: 'refresh_token', refresh_token: rt });

    beforeEach(() => {
      audit = new AuditService(store);
      oauth = new OauthService(store, grants, undefined, audit);
      t0 = Date.parse('2026-12-05T12:00:00Z');
      clock = jest.spyOn(Date, 'now').mockReturnValue(t0);
    });
    afterEach(() => clock.mockRestore());

    it('refresh não estende a sessão: passou de 12 h, pede login de novo', async () => {
      const first = await login(oauth);
      expect(first.expires_in).toBe(3600);
      at(11.5 * H);
      const mid = await refresh(oauth, first.refresh_token);
      // falta meia hora: o access novo não passa do fim da sessão
      expect(mid.expires_in).toBe(1800);
      at(12 * H + 1000);
      expect(await oauth.verifyAccessToken(mid.access_token)).toBeNull();
      await expect(refresh(oauth, mid.refresh_token)).rejects.toMatchObject({
        response: { error: 'invalid_grant', error_description: expect.stringContaining('sessão expirou') },
      });
      const rows = await audit.recent(10);
      expect(rows.some((r) => r.action === 'oauth.session_expired')).toBe(true);
    });

    it('reuso de refresh já rotacionado derruba a sessão inteira e audita', async () => {
      const first = await login(oauth);
      at(60_000);
      const second = await refresh(oauth, first.refresh_token);
      at(120_000);
      await expect(refresh(oauth, first.refresh_token)).rejects.toMatchObject({
        response: { error: 'invalid_grant', error_description: expect.stringContaining('sessão foi encerrada') },
      });
      // o par legítimo mais novo também morre
      expect(await oauth.verifyAccessToken(second.access_token)).toBeNull();
      await expect(refresh(oauth, second.refresh_token)).rejects.toBeInstanceOf(BadRequestException);
      const hit = (await audit.recent(10)).find((r) => r.action === 'oauth.refresh_reuse');
      expect(hit?.result).toBe('denied');
    });

    it('dois refresh simultâneos do mesmo conector: o segundo só é recusado, a sessão segue', async () => {
      const first = await login(oauth);
      const second = await refresh(oauth, first.refresh_token);
      at(3000);
      await expect(refresh(oauth, first.refresh_token)).rejects.toBeInstanceOf(BadRequestException);
      expect(await oauth.verifyAccessToken(second.access_token)).toBeTruthy();
      await expect(refresh(oauth, second.refresh_token)).resolves.toMatchObject({ token_type: 'Bearer' });
    });

    it('prazo da empresa (2 h) vale para o token preso a ela', async () => {
      const clients = { findRecord: async () => ({ features: { security: { sessionHours: 2 } } }) } as unknown as ClientsService;
      const svc = new OauthService(store, grants, clients, audit);
      const first = await login(svc, 'empresa-2h');
      at(2 * H + 1000);
      await expect(refresh(svc, first.refresh_token)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('registro anterior à F4 (sem sessão) ganha sessão de 12 h no primeiro refresh', async () => {
      const first = await login(oauth);
      await store.mutate<OauthTokenRecord, true>('oauth_tokens', (rows) => ({
        // como um registro antigo: sem sessão e com refresh de 30 dias
        rows: rows.map(({ sessionId: _a, sessionStartedAt: _b, sessionExpiresAt: _c, ...r }) => ({
          ...r,
          refreshExpiresAt: new Date(t0 + 30 * 86_400_000).toISOString(),
        }) as OauthTokenRecord),
        result: true,
      }));
      at(30 * 86_400_000 - H); // registro antigo, perto do fim dos 30 dias
      const next = await refresh(oauth, first.refresh_token);
      const id = await oauth.verifyAccessToken(next.access_token);
      expect(id?.sessionStartedAt).toBe(new Date(t0 + 30 * 86_400_000 - H).toISOString());
    });

    it('revogar (RFC 7009) encerra a sessão; segredo errado não revoga nada', async () => {
      const first = await login(oauth);
      const forged = first.refresh_token.replace(/.{4}$/, 'AAAA');
      await oauth.revoke(forged);
      expect(await oauth.verifyAccessToken(first.access_token)).toBeTruthy();
      await oauth.revoke(first.refresh_token);
      expect(await oauth.verifyAccessToken(first.access_token)).toBeNull();
    });
  });
});
