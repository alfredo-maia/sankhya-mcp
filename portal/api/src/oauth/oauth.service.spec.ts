import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { GrantsService } from '../grants/grants.service';
import { OauthService } from './oauth.service';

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
});
