import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';
import { ToolCallsService } from '../audit/tool-calls.service';
import { OauthService } from '../oauth/oauth.service';
import { InternalService } from './internal.service';

/**
 * P1 — sessão aberta reconfere a empresa (concessão, escopo, cliente) e a auditoria
 * por chamada liga cada ferramenta ao usuário certo. Tudo com serviços reais.
 */
describe('Sessão aberta reconfere o acesso e auditoria por chamada', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let clients: ClientsService;
  let grants: GrantsService;
  let tokens: TokensService;
  let toolCalls: ToolCallsService;
  let internal: InternalService;
  let social: string;
  let zapi: string;
  let userId: string;

  const mkClient = async (name: string) =>
    (await clients.create({
      name, environment: 'producao', baseUrl: `https://${name.toLowerCase()}.exemplo/mge`, apiType: 'legacy',
      erpUser: 'mcp', erpPassword: 'x',
    } as any)).id;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-recheck-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    const vault = new VaultService();
    clients = new ClientsService(store, vault, new VpnService(store, new VaultService()));
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    toolCalls = new ToolCallsService(store, vault);
    const audit = new AuditService(store);
    const oauth = new OauthService(store, grants, clients, audit);
    internal = new InternalService(tokens, users, grants, clients, new VpnService(store, new VaultService()), audit, oauth, undefined, toolCalls);
    social = await mkClient('Social');
    zapi = await mkClient('Zapi');
    userId = (await users.create({ username: 'operador-zapi', password: 'senha-forte1', role: 'operador' })).id;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  const token = async (clientIds: string[] | null = null) =>
    (await tokens.create({ userId, name: 't', clientIds })).plaintext;

  it('concessão removida derruba a sessão aberta (antes só o token era conferido)', async () => {
    await grants.upsert(userId, zapi, 'read');
    const t = await token();
    await expect(internal.check(t, undefined, {}, { clientId: zapi, access: 'read' })).resolves.toMatchObject({ ok: true });
    const g = (await grants.listByUser(userId))[0];
    await grants.remove(g.id);
    await expect(internal.check(t, undefined, {}, { clientId: zapi, access: 'read' })).rejects.toBeInstanceOf(ForbiddenException);
    // sem empresa ativa o check continua só de token (sessão multi antes de escolher)
    await expect(internal.check(t)).resolves.toMatchObject({ ok: true });
  });

  it('escrita rebaixada para leitura derruba a sessão aberta com escrita', async () => {
    await grants.upsert(userId, zapi, 'write');
    const t = await token();
    await expect(internal.check(t, undefined, {}, { clientId: zapi, access: 'write' })).resolves.toMatchObject({ ok: true });
    await grants.upsert(userId, zapi, 'read');
    await expect(internal.check(t, undefined, {}, { clientId: zapi, access: 'write' })).rejects.toThrow(/mudou para leitura/);
    await expect(internal.check(t, undefined, {}, { clientId: zapi, access: 'read' })).resolves.toMatchObject({ ok: true });
  });

  it('empresa de outro cliente: sem concessão, escopo do token ou cliente desativado → recusa', async () => {
    await grants.upsert(userId, zapi, 'read');
    const t = await token();
    // usuário da Zapi informando a Social como empresa ativa
    await expect(internal.check(t, undefined, {}, { clientId: social, access: 'read' })).rejects.toBeInstanceOf(ForbiddenException);
    // token com escopo só da Zapi, mesmo com concessão nas duas
    await grants.upsert(userId, social, 'read');
    const scoped = await token([zapi]);
    await expect(internal.check(scoped, undefined, {}, { clientId: social, access: 'read' })).rejects.toThrow(/escopo/);
    // cliente desativado
    await clients.update(zapi, { active: false } as any);
    await expect(internal.check(t, undefined, {}, { clientId: zapi, access: 'read' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('auditoria: resumo da Central de Certificações só com os campos conhecidos; ausente quando não observada', async () => {
    await grants.upsert(userId, zapi, 'read');
    const t = await token();
    const base = { agentToken: t, clientId: zapi, tool: 'mge_dbexplorer_query', outcome: 'ok' as const };
    await internal.recordToolCall({ ...base, certificacao: {
      status: 'filtraria', codUsu: 7, versao: '4.36b145', ms: 12, extra: 'fora',
      tabelas: [{ tabela: 'TGFCAB', instancias: ['Empresa', 9], linhas: ['dado'] }, null, { instancias: [] }],
    } });
    for (const status of ['filtrada', 'recusada', 'liberaria']) await internal.recordToolCall({ ...base, certificacao: { status } });
    await internal.recordToolCall({ ...base, certificacao: { status: 'inventado' } });
    await internal.recordToolCall(base);
    const rows = await toolCalls.query({ userIds: [userId] });
    const com = rows.filter((r) => 'certificacao' in r);
    expect(rows).toHaveLength(6);
    expect(com.map((r) => r.certificacao).reverse()).toEqual([
      { status: 'filtraria', codUsu: 7, versao: '4.36b145', ms: 12, tabelas: [{ tabela: 'TGFCAB', instancias: ['Empresa'] }] },
      { status: 'filtrada' }, { status: 'recusada' }, { status: 'liberaria' },
    ]);
  });

  it('auditoria por chamada: usuário vem do token (não do gateway), argumentos cifrados', async () => {
    await grants.upsert(userId, zapi, 'read');
    const t = await token();
    await internal.recordToolCall({
      agentToken: t, clientId: zapi, tool: 'mge_dbexplorer_query', outcome: 'ok',
      args: { sql: "SELECT NOMEPARC FROM TGFPAR WHERE CODPARC = 7" }, rows: 1, ms: 42, sessionId: 's-1', integracaoCodUsu: 20,
    });
    await internal.recordToolCall({ agentToken: t, clientId: zapi, tool: 'mge_crud_find', outcome: 'recusa', detail: 'tabela protegida' });
    const rows = await toolCalls.query({ userIds: [userId] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ userId, clientId: zapi, tool: 'mge_crud_find', outcome: 'recusa', channel: 'mcp', via: 'agent-token', integracaoCodUsu: null });
    expect(rows[1].integracaoCodUsu).toBe(20);
    // o SQL não fica em claro no banco; só quem lê a auditoria decifra
    const raw = JSON.stringify(await store.readAll('tool_calls'));
    expect(raw).not.toContain('TGFPAR');
    expect(toolCalls.argsOf(rows[1])).toEqual({ sql: 'SELECT NOMEPARC FROM TGFPAR WHERE CODPARC = 7' });
    // token falso não grava nada
    await expect(internal.recordToolCall({ agentToken: 'smcp_falso-falso', tool: 'x', outcome: 'ok' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await toolCalls.query({})).toHaveLength(2);
    // filtro por empresa não mistura
    expect(await toolCalls.query({ clientIds: [social] })).toHaveLength(0);
  });

  it('token do WhatsApp é registrado no canal whatsapp', async () => {
    await grants.upsert(userId, zapi, 'read');
    const wa = (await tokens.create({ userId, name: 'wa', purpose: 'whatsapp' })).plaintext;
    await internal.recordToolCall({ agentToken: wa, clientId: zapi, tool: 'mge_crud_find', outcome: 'ok' });
    expect((await toolCalls.query({}))[0].channel).toBe('whatsapp');
  });
});
