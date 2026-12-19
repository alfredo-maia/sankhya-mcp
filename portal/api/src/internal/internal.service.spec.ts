import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from '../oauth/oauth.service';
import { ErpLinksService } from '../erp-links/erp-links.service';
import { InternalService } from './internal.service';

describe('InternalService.resolve', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let clients: ClientsService;
  let grants: GrantsService;
  let tokens: TokensService;
  let audit: AuditService;
  let internal: InternalService;
  let clientId: string;

  async function newToken(userId: string, clientIds: string[] | null = null) {
    return (await tokens.create({ userId, name: 't', clientIds })).plaintext;
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-internal-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    clients = new ClientsService(store, new VaultService(), new VpnService(store, new VaultService()));
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    audit = new AuditService(store);
    const oauth = new OauthService(store, grants);
    const vpn = new VpnService(store, new VaultService());
    internal = new InternalService(tokens, users, grants, clients, vpn, audit, oauth);

    const client = await clients.create({
      name: 'Perfumista',
      environment: 'producao',
      baseUrl: 'https://erp.com/mge',
      apiType: 'legacy_token',
      erpUser: 'mcp',
      erpPassword: 's3nha',
      gwClientId: 'cid',
      gwClientSecret: 'csec',
      gwToken: 'xtok',
    } as any);
    clientId = client.id;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  it('status da VPN do cliente: só pelo vínculo explícito, nunca pela faixa do IP', async () => {
    const vpn = new VpnService(store, new VaultService());
    const lan = await clients.create({
      name: 'Cliente LAN',
      environment: 'producao',
      baseUrl: 'http://192.168.100.92:8180/mge',
      apiType: 'legacy',
      erpUser: 'SUP',
      erpPassword: 'x',
    } as any);
    // VPN de OUTRO cliente com a mesma faixa: não vale para este
    const nova = await vpn.create({
      label: 'vpn-nova',
      type: 'fortinet-ssl',
      gateway: '177.10.144.210:4433',
      subnets: ['192.168.100.0/24'],
      username: 'u',
      password: 'p',
    });
    expect(await internal.vpnStatusForClient(lan.id)).toEqual({ vpnNetwork: null, status: null });

    const social = await vpn.create({ label: 'social', type: 'fortinet-ssl', gateway: 'vpn.social:10443', username: 'u', password: 'p' });
    await clients.update(lan.id, { vpnNetworkId: social.id } as any);
    await vpn.test(nova.id, 0); // a ativa é a de outro cliente
    expect(await internal.vpnStatusForClient(lan.id)).toEqual({ vpnNetwork: 'social', status: 'inactive' });
    await vpn.test(social.id, 0);
    await vpn.reportFromAgent({ networkId: social.id, state: 'up' });
    expect(await internal.vpnStatusForClient(lan.id)).toEqual({ vpnNetwork: 'social', status: 'up' });
  });

  it('admin resolve qualquer cliente (write) e recebe segredos em claro', async () => {
    const admin = await users.create({
      username: 'admin',
      password: 'admin-forte1',
      role: 'admin',
    });
    const tok = await newToken(admin.id);
    const res = await internal.resolve(tok, clientId);
    expect(res.access).toBe('write');
    expect(res.apiType).toBe('legacy_token');
    expect(res.baseUrl).toBe('https://erp.com/mge');
    expect(res.secrets.erpPassword).toBe('s3nha');
    expect(res.secrets.gwToken).toBe('xtok');
  });

  it('resolve devolve o glossário da empresa (lista limpa); sem glossário, lista vazia', async () => {
    const admin = await users.create({ username: 'admin', password: 'admin-forte1', role: 'admin' });
    const tok = await newToken(admin.id);
    expect((await internal.resolve(tok, clientId)).glossario).toEqual([]);
    await clients.update(clientId, { glossario: [{ termo: 'vendas', definicao: ' TOPs 55 e 97 ' }] } as any);
    expect((await internal.resolve(tok, clientId)).glossario).toEqual([{ termo: 'vendas', definicao: 'TOPs 55 e 97' }]);
    // a auditoria do resolve não leva o conteúdo do glossário
    expect(JSON.stringify(await audit.recent(20))).not.toContain('TOPs 55');
  });

  it('resolve devolve o CODUSU vinculado da própria pessoa naquela empresa (e null sem vínculo)', async () => {
    const ana = await users.create({ username: 'ana', password: 'ana-forte-123', role: 'admin' });
    const bia = await users.create({ username: 'bia', password: 'bia-forte-123', role: 'admin' });
    const outra = await clients.create({
      name: 'Outra', environment: 'producao', baseUrl: 'https://outra.com/mge', apiType: 'legacy',
      erpUser: 'mcp', erpPassword: 'x',
    } as any);
    await store.mutate('erp_links', () => ({
      rows: [
        { userId: ana.id, clientId, codUsu: 77, nomeUsu: 'ANA', verifiedAt: new Date().toISOString() },
        { userId: bia.id, clientId: outra.id, codUsu: 5, nomeUsu: 'BIA', verifiedAt: new Date().toISOString() },
      ],
      result: true,
    }));
    const comVinculo = new InternalService(tokens, users, grants, clients, new VpnService(store, new VaultService()), audit,
      new OauthService(store, grants), undefined, undefined,
      new ErpLinksService(store, clients, grants, audit));
    expect((await comVinculo.resolve(await newToken(ana.id), clientId)).erpCodUsu).toBe(77);
    // token comum (MCP normal): o gateway também aplica a trava de telas do Sankhya
    expect((await comVinculo.resolve(await newToken(ana.id), clientId)).erpPermissions).toBe(true);
    expect((await comVinculo.resolve(await newToken(ana.id), outra.id)).erpCodUsu).toBeNull();
    // o vínculo da Bia em outra empresa não vaza para a empresa desta chamada
    expect((await comVinculo.resolve(await newToken(bia.id), clientId)).erpCodUsu).toBeNull();
    expect((await comVinculo.resolve(await newToken(bia.id), outra.id)).erpCodUsu).toBe(5);
  });

  it('sankhya-vinculo: CODUSU se já confirmado; senão link da própria pessoa, só para empresa do alcance do token', async () => {
    const ana = await users.create({ username: 'ana', password: 'ana-forte-123', role: 'admin' });
    const outra = await clients.create({
      name: 'Outra', environment: 'homologacao', baseUrl: 'https://outra.com/mge', apiType: 'legacy',
      erpUser: 'mcp', erpPassword: 'x',
    } as any);
    await store.mutate('erp_links', () => ({
      rows: [{ userId: ana.id, clientId, codUsu: 77, nomeUsu: 'ANA', verifiedAt: new Date().toISOString() }],
      result: true,
    }));
    const pedidos: { sub: string; clientId: string }[] = [];
    const wa = { portalLinkUrl: async (actor: { sub: string }, cid: string) => { pedidos.push({ sub: actor.sub, clientId: cid }); return 'https://portal.exemplo/?entrar=abcdefghijklmnopqrstuvwx'; } };
    const svc = new InternalService(tokens, users, grants, clients, new VpnService(store, new VaultService()), audit,
      new OauthService(store, grants), undefined, undefined,
      new ErpLinksService(store, clients, grants, audit), wa as any);
    // já confirmado: devolve o código e não gera link
    expect(await svc.sankhyaVinculo(await newToken(ana.id), undefined, clientId)).toEqual({ codUsu: 77 });
    expect(pedidos).toHaveLength(0);
    // pendente: link da própria dona do token, para aquela empresa
    const r = await svc.sankhyaVinculo(await newToken(ana.id), undefined, outra.id);
    expect(r).toEqual({ url: 'https://portal.exemplo/?entrar=abcdefghijklmnopqrstuvwx', empresa: 'Outra (homologacao)', minutos: 60 });
    expect(pedidos).toEqual([{ sub: ana.id, clientId: outra.id }]);
    // token limitado a outra empresa não pede link desta
    await expect(svc.sankhyaVinculo(await newToken(ana.id, [clientId]), undefined, outra.id)).rejects.toBeInstanceOf(ForbiddenException);
    // token do WhatsApp tem o próprio fluxo
    const wtok = (await tokens.create({ userId: ana.id, name: 'w', clientIds: null, purpose: 'whatsapp' } as any)).plaintext;
    await expect(svc.sankhyaVinculo(wtok, undefined, outra.id)).rejects.toBeInstanceOf(ForbiddenException);
    // credencial inválida ou ausente
    await expect(svc.sankhyaVinculo('smcp_invalido_123', undefined, outra.id)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.sankhyaVinculo(undefined, undefined, outra.id)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(pedidos).toHaveLength(1);
  });

  it('resolve devolve relay/writeStrategy/activator do cadastro e o write-back grava nós', async () => {
    const admin = await users.create({
      username: 'admin2',
      password: 'admin-forte1',
      role: 'admin',
    });
    await clients.update(clientId, {
      relayActionId: '1042',
      writeStrategy: 'relay',
      databaseType: 'oracle',
      activator: { actionId: '1109', moduleId: '264', cluster: false, enabled: false },
    } as any);
    const res = await internal.resolve(await newToken(admin.id), clientId);
    expect(res.databaseType).toBe('oracle');
    expect(res.relayActionId).toBe('1042');
    expect(res.writeStrategy).toBe('relay');
    expect(res.activator?.actionId).toBe('1109');
    expect(res.activator?.expectedNodes).toEqual([]);

    const back = await internal.recordActivatorNodes(
      clientId,
      ['10.0.0.1', '10.0.0.2'],
      true, // cluster descoberto pelo REGISTER
    );
    expect(back.expectedNodes).toEqual(['10.0.0.1', '10.0.0.2']);
    const res2 = await internal.resolve(await newToken(admin.id), clientId);
    expect(res2.activator?.expectedNodes).toEqual(['10.0.0.1', '10.0.0.2']);
    expect(res2.activator?.cluster).toBe(true);
  });

  it('resolve devolve features do cadastro (opt-in por empresa)', async () => {
    const admin = await users.create({
      username: 'admin-feat',
      password: 'admin-forte1',
      role: 'admin',
    });
    await clients.update(clientId, {
      features: {
        knowledgeBase: { enabled: true },
        memory: {
          enabled: true,
          capture: true,
          briefing: false,
          limits: { retentionDays: 90, recallLimit: 10 },
        },
      },
    } as any);
    const res = await internal.resolve(await newToken(admin.id), clientId);
    expect(res.features?.knowledgeBase?.enabled).toBe(true);
    expect(res.features?.memory?.enabled).toBe(true);
    expect(res.features?.memory?.capture).toBe(true);
    expect(res.features?.memory?.briefing).toBe(false);
    expect(res.features?.memory?.limits).toEqual({
      retentionDays: 90,
      recallLimit: 10,
    });

    // cliente sem features → null (tudo desligado)
    await clients.update(clientId, { features: null } as any);
    const res2 = await internal.resolve(await newToken(admin.id), clientId);
    expect(res2.features).toBeNull();
  });

  it('operador com concessão read resolve com access read', async () => {
    const op = await users.create({
      username: 'maria',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientId, 'read');
    const res = await internal.resolve(await newToken(op.id), clientId);
    expect(res.access).toBe('read');
    expect(res.secrets.erpUser).toBe('mcp');
  });

  it('operador SEM concessão é negado (Forbidden)', async () => {
    const op = await users.create({
      username: 'joao',
      password: 'senhaforte1',
      role: 'operador',
    });
    await expect(
      internal.resolve(await newToken(op.id), clientId),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('token restrito a outro cliente é negado (escopo)', async () => {
    const op = await users.create({
      username: 'ana',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientId, 'read');
    const scoped = await newToken(op.id, ['00000000-0000-0000-0000-000000000000']);
    await expect(internal.resolve(scoped, clientId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('token inválido -> Unauthorized', async () => {
    await expect(internal.resolve('smcp_x_y', clientId)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('usuário inativo -> Unauthorized', async () => {
    const op = await users.create({
      username: 'bob',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientId, 'read');
    const tok = await newToken(op.id);
    await users.setActive(op.id, false);
    await expect(internal.resolve(tok, clientId)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('cliente inativo -> NotFound', async () => {
    const admin = await users.create({
      username: 'admin',
      password: 'admin-forte1',
      role: 'admin',
    });
    await clients.update(clientId, { active: false } as any);
    await expect(
      internal.resolve(await newToken(admin.id), clientId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('registra auditoria de ok e de negado (sem segredos)', async () => {
    const op = await users.create({
      username: 'cris',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientId, 'read');
    await internal.resolve(await newToken(op.id), clientId); // ok
    await internal.resolve('smcp_x_y', clientId).catch(() => undefined); // denied
    const recent = await audit.recent(10);
    expect(recent.some((e) => e.result === 'ok')).toBe(true);
    expect(recent.some((e) => e.result === 'denied')).toBe(true);
    const blob = JSON.stringify(recent);
    expect(blob).not.toContain('s3nha');
    expect(blob).not.toContain('xtok');
  });

  it('token só de leitura rebaixa a escrita do admin (resolve e my-clients)', async () => {
    const admin = await users.create({
      username: 'admin-ro',
      password: 'admin-forte1',
      role: 'admin',
    });
    const ro = (await tokens.create({ userId: admin.id, name: 'ro', maxAccess: 'read' }))
      .plaintext;
    const res = await internal.resolve(ro, clientId);
    expect(res.access).toBe('read');
    expect(res.tokenReadOnly).toBe(true);
    const mine = await internal.myClients(ro);
    expect(mine.clients.every((c) => c.access === 'read' && c.tokenReadOnly)).toBe(true);
    // 'write' explícito não eleva nada: segue a concessão (admin = write)
    const rw = (await tokens.create({ userId: admin.id, name: 'rw', maxAccess: 'write' }))
      .plaintext;
    expect((await internal.resolve(rw, clientId)).access).toBe('write');
  });

  it('teto de leitura nunca eleva uma concessão inexistente', async () => {
    const op = await users.create({
      username: 'sem-grant',
      password: 'senhaforte1',
      role: 'operador',
    });
    const ro = (await tokens.create({ userId: op.id, name: 'ro', maxAccess: 'read' }))
      .plaintext;
    await expect(internal.resolve(ro, clientId)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

// ───────────── Roteamento multi-cliente: myClients + OAuth por cliente ─────────────
function b64url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
const V = 'a-very-long-pkce-code-verifier-value-1234567890';
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';

describe('InternalService — roteamento multi-cliente', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let clients: ClientsService;
  let grants: GrantsService;
  let tokens: TokensService;
  let oauth: OauthService;
  let internal: InternalService;
  let clientA: string;
  let clientB: string;

  async function agentToken(userId: string, clientIds: string[] | null = null) {
    return (await tokens.create({ userId, name: 't', clientIds })).plaintext;
  }

  /** Emite um access token OAuth pelo fluxo real (fixo num cliente ou amplo). */
  async function oauthToken(
    user: { sub: string; role: string },
    target: string | null,
  ): Promise<string> {
    const reg = await oauth.register({
      client_name: 'ChatGPT',
      redirect_uris: [REDIRECT],
    });
    const reqId = await oauth.createAuthRequest({
      client_id: String(reg.client_id),
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: b64url(createHash('sha256').update(V, 'ascii').digest()),
      code_challenge_method: 'S256',
      scope: 'mcp',
    });
    const { redirectTo } = await oauth.decide(reqId, user, target, true);
    const code = new URL(redirectTo).searchParams.get('code')!;
    const tok = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: V,
      redirect_uri: REDIRECT,
      client_id: String(reg.client_id),
    });
    return tok.access_token;
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-internal-multi-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    clients = new ClientsService(store, new VaultService(), new VpnService(store, new VaultService()));
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    oauth = new OauthService(store, grants);
    internal = new InternalService(
      tokens,
      users,
      grants,
      clients,
      new VpnService(store, new VaultService()),
      new AuditService(store),
      oauth,
    );
    clientA = (
      await clients.create({
        name: 'Social',
        environment: 'producao',
        baseUrl: 'https://social.com/mge',
        apiType: 'legacy',
        erpUser: 'sup',
        erpPassword: 'sa',
      } as any)
    ).id;
    clientB = (
      await clients.create({
        name: 'RM',
        environment: 'homologacao',
        baseUrl: 'https://rm.com/mge',
        apiType: 'legacy',
        erpUser: 'sup',
        erpPassword: 'sb',
      } as any)
    ).id;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  it('myClients(agentToken) lista só os clientes com concessão (anti-enumeração)', async () => {
    const op = await users.create({
      username: 'op1',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientA, 'read');
    const res = await internal.myClients(await agentToken(op.id));
    expect(res.mode).toBe('multi');
    expect(res.pinnedClientId).toBeNull();
    expect(res.clients.map((c) => c.clientId)).toEqual([clientA]);
    expect(res.clients[0]).toMatchObject({
      name: 'Social',
      access: 'read',
      isProduction: true,
    });
  });

  it('myClients(admin) lista todos como write', async () => {
    const admin = await users.create({
      username: 'adm',
      password: 'admin-forte1',
      role: 'admin',
    });
    const res = await internal.myClients(await agentToken(admin.id));
    expect(new Set(res.clients.map((c) => c.clientId))).toEqual(
      new Set([clientA, clientB]),
    );
    expect(res.clients.every((c) => c.access === 'write')).toBe(true);
  });

  it('myClients respeita o escopo clientIds do token de agente', async () => {
    const op = await users.create({
      username: 'op2',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientA, 'read');
    await grants.upsert(op.id, clientB, 'write');
    const scoped = await agentToken(op.id, [clientB]);
    const res = await internal.myClients(scoped);
    expect(res.clients.map((c) => c.clientId)).toEqual([clientB]);
  });

  it('myClients(oauth amplo) lista os concedidos; oauth fixo lista só o seu', async () => {
    const op = await users.create({
      username: 'op3',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientA, 'read');
    await grants.upsert(op.id, clientB, 'write');
    const broad = await oauthToken({ sub: op.id, role: 'operador' }, null);
    const resBroad = await internal.myClients(undefined, broad);
    expect(resBroad.mode).toBe('multi');
    expect(resBroad.pinnedClientId).toBeNull();
    expect(new Set(resBroad.clients.map((c) => c.clientId))).toEqual(
      new Set([clientA, clientB]),
    );
    const fixed = await oauthToken({ sub: op.id, role: 'operador' }, clientA);
    const resFixed = await internal.myClients(undefined, fixed);
    expect(resFixed.mode).toBe('single');
    expect(resFixed.pinnedClientId).toBe(clientA);
    expect(resFixed.clients.map((c) => c.clientId)).toEqual([clientA]);
  });

  it('resolveByOAuthForClient: token amplo resolve o cliente escolhido (grant vigente)', async () => {
    const op = await users.create({
      username: 'op4',
      password: 'senhaforte1',
      role: 'operador',
    });
    await grants.upsert(op.id, clientA, 'write');
    const broad = await oauthToken({ sub: op.id, role: 'operador' }, null);
    const res = await internal.resolveByOAuthForClient(broad, clientA);
    expect(res.clientId).toBe(clientA);
    expect(res.access).toBe('write');
    expect(res.secrets.erpPassword).toBe('sa');
  });

  it('resolveByOAuthForClient: token FIXO rejeita cliente diferente (Forbidden)', async () => {
    const admin = await users.create({
      username: 'adm2',
      password: 'admin-forte1',
      role: 'admin',
    });
    const fixed = await oauthToken({ sub: admin.id, role: 'admin' }, clientA);
    await expect(
      internal.resolveByOAuthForClient(fixed, clientB),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('resolveByOAuthForClient: token amplo + grant revogado → Forbidden', async () => {
    const op = await users.create({
      username: 'op5',
      password: 'senhaforte1',
      role: 'operador',
    });
    const g = await grants.upsert(op.id, clientA, 'write');
    const broad = await oauthToken({ sub: op.id, role: 'operador' }, null);
    await grants.remove(g.id); // revogado DEPOIS de emitir o token
    await expect(
      internal.resolveByOAuthForClient(broad, clientA),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('resolveByOAuth (sem clientId) em token amplo → Unauthorized (exige seleção)', async () => {
    const admin = await users.create({
      username: 'adm3',
      password: 'admin-forte1',
      role: 'admin',
    });
    const broad = await oauthToken({ sub: admin.id, role: 'admin' }, null);
    await expect(internal.resolveByOAuth(broad)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
