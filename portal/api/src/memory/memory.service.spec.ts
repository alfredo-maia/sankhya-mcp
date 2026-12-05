import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { UsersService } from '../users/users.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { OauthService } from '../oauth/oauth.service';
import { ClientsService } from '../clients/clients.service';
import { AiMemoryScope, MemoryService } from './memory.service';
import {
  AiMemoryClient,
  ListArgs,
  QueryArgs,
  WritePageArgs,
  DeletePageArgs,
  BriefingArgs,
  MemoryLevel,
  MemoryRecord,
} from './aimemory.client';

/**
 * Fake do AiMemoryClient: injetado no lugar do client HTTP real. Conta chamadas
 * (para provar idempotência) e mantém as páginas em memória por `ws:project`
 * (para o roundtrip remember→recall). NÃO chama o ai-memory real.
 */
class FakeAiMemoryClient {
  on = true;
  calls = {
    ensureUser: 0,
    ensureProject: 0,
    grant: 0,
    createApiKey: 0,
    write: 0,
    query: 0,
    del: 0,
    list: 0,
    briefing: 0,
    consolidate: 0,
    autoImprove: 0,
    observe: 0,
  };
  grantsLog: Array<{ username: string; workspace: string; project: string; level: MemoryLevel }> = [];
  consolidateLog: Array<{ workspace: string; project: string }> = [];
  observeLog: Array<{
    workspace: string;
    project: string;
    event: string;
    sessionId: string;
    tool?: string;
    entities?: Record<string, unknown>;
  }> = [];
  private pages = new Map<string, Map<string, { path: string; body: string }>>();

  configured(): boolean {
    return this.on;
  }

  async ensureProjectRestricted(workspace: string, project: string): Promise<boolean> {
    this.calls.ensureProject++;
    this.bucket(workspace, project);
    return true;
  }
  async ensureUser(_username: string): Promise<void> {
    this.calls.ensureUser++;
  }
  async grant(username: string, workspace: string, project: string, level: MemoryLevel): Promise<boolean> {
    this.calls.grant++;
    this.grantsLog.push({ username, workspace, project, level });
    return true;
  }
  async createApiKey(username: string, _label: string): Promise<string> {
    this.calls.createApiKey++;
    return `aim_${username}_${this.calls.createApiKey}`;
  }

  private bucket(ws: string, project: string) {
    const k = `${ws}:${project}`;
    if (!this.pages.has(k)) this.pages.set(k, new Map());
    return this.pages.get(k)!;
  }

  async writePage(_aim: string, a: WritePageArgs): Promise<{ path: string }> {
    this.calls.write++;
    this.bucket(a.workspace, a.project).set(a.path, { path: a.path, body: a.body });
    return { path: a.path };
  }
  async query(_aim: string, a: QueryArgs): Promise<MemoryRecord[]> {
    this.calls.query++;
    return [...this.bucket(a.workspace, a.project).values()]
      .filter((p) => p.body.includes(a.query))
      .map((p) => ({ path: p.path, snippet: p.body }));
  }
  async briefing(_aim: string, a: BriefingArgs): Promise<unknown> {
    this.calls.briefing++;
    return { workspace: a.workspace, project: a.project, pages: 0 };
  }
  async deletePage(_aim: string, a: DeletePageArgs): Promise<{ path: string; deleted: boolean }> {
    this.calls.del++;
    const had = this.bucket(a.workspace, a.project).delete(a.path);
    return { path: a.path, deleted: had };
  }
  async list(_aim: string, a: ListArgs): Promise<MemoryRecord[]> {
    this.calls.list++;
    return [...this.bucket(a.workspace, a.project).values()].map((p) => ({ path: p.path }));
  }

  // --- Manutenção (ROOT token; sem identidade de usuário) ---
  async consolidate(
    workspace: string,
    project: string,
  ): Promise<{ ok: boolean; skipped?: string }> {
    this.calls.consolidate++;
    this.consolidateLog.push({ workspace, project });
    return { ok: true };
  }
  async autoImprove(
    workspace: string,
    project: string,
  ): Promise<{ ok: boolean; skipped?: string }> {
    this.calls.autoImprove++;
    this.consolidateLog.push({ workspace, project });
    return { ok: true };
  }

  // --- Observação de sessão (ROOT token; via /hook) ---
  async observe(a: {
    workspace: string;
    project: string;
    event: string;
    sessionId: string;
    tool?: string;
    entities?: Record<string, unknown>;
  }): Promise<{ ok: boolean }> {
    this.calls.observe++;
    this.observeLog.push(a);
    return { ok: true };
  }

  // P6c: leitura root da atividade recente. `activityHits` é configurável pelo
  // teste; registra o escopo pedido em `activityLog`.
  activityHits: MemoryRecord[] = [];
  activityLog: Array<{ workspace: string; project: string; limit: number }> = [];
  async recentActivityRoot(workspace: string, project: string, limit: number): Promise<MemoryRecord[]> {
    this.activityLog.push({ workspace, project, limit });
    return this.activityHits.slice(0, limit);
  }
}

/**
 * Fake do ClientsService: só o necessário para o gate por empresa de
 * `consolidate` — `findRecord(id)` devolve um registro com `features` (ou
 * undefined). NÃO toca no Store real.
 */
class FakeClientsService {
  records = new Map<string, { id: string; active: boolean; features?: Record<string, any> }>();
  setMemoryEnabled(id: string, enabled: boolean) {
    this.records.set(id, { id, active: true, features: { memory: { enabled } } });
  }
  set(id: string, rec: { active?: boolean; features?: Record<string, any> }) {
    this.records.set(id, { id, active: rec.active ?? true, features: rec.features });
  }
  async findRecord(id: string) {
    return this.records.get(id);
  }
}

describe('MemoryService', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let grants: GrantsService;
  let tokens: TokensService;
  let oauth: OauthService;
  let vault: VaultService;
  let fake: FakeAiMemoryClient;
  let clientsFake: FakeClientsService;
  let memory: MemoryService;
  let clientId: string;

  function build(f: FakeAiMemoryClient = fake): MemoryService {
    return new MemoryService(
      tokens,
      oauth,
      grants,
      users,
      vault,
      store,
      clientsFake as unknown as ClientsService,
      f as unknown as AiMemoryClient,
    );
  }

  async function newToken(userId: string, clientIds: string[] | null = null) {
    return (await tokens.create({ userId, name: 't', clientIds })).plaintext;
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-memory-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    vault = new VaultService();
    oauth = new OauthService(store, grants);
    fake = new FakeAiMemoryClient();
    clientsFake = new FakeClientsService();
    memory = build();
    clientId = randomUUID();
    // empresa ativa com a memória ligada (o gate da fachada exige)
    clientsFake.setMemoryEnabled(clientId, true);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  async function writeUser(role: 'operador' | 'leitor' = 'operador') {
    return users.create({
      username: `u-${randomUUID().slice(0, 8)}`,
      password: 'senha-forte1',
      role,
    });
  }

  // (a) fachada desligada
  it('responde "memória não configurada" quando o client não está configurado', async () => {
    fake.on = false;
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);
    await expect(
      memory.remember({ agentToken: tok, clientId, text: 'oi' }),
    ).rejects.toThrow(ServiceUnavailableException);
    await expect(
      memory.remember({ agentToken: tok, clientId, text: 'oi' }),
    ).rejects.toThrow(/não configurada/);
  });

  // (b) resolveIdentity
  it('resolveIdentity: token válido → userId+access; sem concessão → 403', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const id = await memory.resolveIdentity({ agentToken: tok, clientId });
    expect(id.userId).toBe(u.id);
    expect(id.access).toBe('write');

    const outro = randomUUID();
    await expect(
      memory.resolveIdentity({ agentToken: tok, clientId: outro }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('resolveIdentity: sem token nenhum → 401', async () => {
    await expect(memory.resolveIdentity({ clientId })).rejects.toThrow(UnauthorizedException);
  });

  it('resolveIdentity: admin tem write sem concessão', async () => {
    const admin = await users.create({
      username: 'admin',
      password: 'admin-forte1',
      role: 'admin',
    });
    const tok = await newToken(admin.id);
    const id = await memory.resolveIdentity({ agentToken: tok, clientId });
    expect(id.access).toBe('write');
  });

  // (c) provisionamento idempotente (lazy, dirigido por write)
  it('provisionamento é idempotente: não recria a chave aim_ nem re-restringe o projeto', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    // remember(personal): cria a credencial (1x) e restringe SÓ o projeto pessoal
    // (o time só é provisionado quando tocado). O usuário é criador → sem grant.
    await memory.remember({ agentToken: tok, clientId, text: 'primeira' });
    expect(fake.calls.createApiKey).toBe(1);
    expect(fake.calls.ensureUser).toBe(1);
    expect(fake.calls.ensureProject).toBe(1); // só o pessoal
    expect(fake.calls.grant).toBe(0); // criador do próprio projeto, sem grant
    expect(fake.calls.write).toBe(1);

    await memory.remember({ agentToken: tok, clientId, text: 'segunda' });
    expect(fake.calls.createApiKey).toBe(1); // NÃO recriou
    expect(fake.calls.ensureProject).toBe(1); // NÃO re-restringiu
    expect(fake.calls.write).toBe(2);

    // Novo service (simula reinício): lê a credencial e os markers do Store.
    const memory2 = build();
    await memory2.remember({ agentToken: tok, clientId, text: 'terceira' });
    expect(fake.calls.createApiKey).toBe(1);
    expect(fake.calls.ensureUser).toBe(1);
    expect(fake.calls.ensureProject).toBe(1); // marker persistido → não re-restringe
    expect(fake.calls.write).toBe(3);
  });

  it('a chave aim_ é guardada cifrada no Store (nunca em claro)', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);
    await memory.remember({ agentToken: tok, clientId, text: 'x' });

    const rows = await store.readAll<{ aimKeyEnc: string; userId: string }>('aim_credentials');
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(u.id);
    expect(rows[0].aimKeyEnc.startsWith('v1:')).toBe(true);
    expect(rows[0].aimKeyEnc).not.toContain('aim_');
    expect(vault.decrypt(rows[0].aimKeyEnc).startsWith('aim_')).toBe(true);
  });

  // (d) roundtrip remember→recall
  it('remember→recall: devolve o que foi escrito, marcando a origem', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const w = await memory.remember({
      agentToken: tok,
      clientId,
      text: 'cliente prefere boleto banana',
    });
    expect(w.scope).toBe('personal');
    expect(w.id).toMatch(/^notes\/mem-/);

    const r = await memory.recall({ agentToken: tok, clientId, query: 'banana' });
    expect(r.results).toHaveLength(1);
    expect(r.results[0].scope).toBe('personal');
    expect(r.results[0].id).toBe(w.id); // id normalizado = path da página
    expect(r.results[0].text).toContain('banana'); // texto volta na busca

    // forget remove a página
    const f = await memory.forget({ agentToken: tok, clientId, id: w.id });
    expect(f.deleted).toBe(true);
    const r2 = await memory.recall({ agentToken: tok, clientId, query: 'banana' });
    expect(r2.results).toHaveLength(0);
  });

  // BUG corrigido: forget sem escopo deve achar no TIME (fallback) e nunca dar
  // sucesso falso para id inexistente.
  it('forget sem escopo apaga memória de TIME (fallback) e nega id inexistente', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);
    const w = await memory.remember({ agentToken: tok, clientId, scope: 'team', text: 'nota de time maçã' });
    expect(w.scope).toBe('team');

    // esquecer SEM escopo → tenta pessoal (não acha) e depois time (acha, remove)
    const f = await memory.forget({ agentToken: tok, clientId, id: w.id });
    expect(f.deleted).toBe(true);
    expect(f.scope).toBe('team');
    const r = await memory.recall({ agentToken: tok, clientId, query: 'maçã' });
    expect(r.results).toHaveLength(0);

    // id inexistente → deleted:false (sem "removida" enganoso)
    const none = await memory.forget({ agentToken: tok, clientId, id: 'notes/nao-existe.md' });
    expect(none.deleted).toBe(false);
  });

  it('recall mescla pessoal + time', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);
    await memory.remember({ agentToken: tok, clientId, scope: 'personal', text: 'alvo pessoal' });
    await memory.remember({ agentToken: tok, clientId, scope: 'team', text: 'alvo time' });

    const r = await memory.recall({ agentToken: tok, clientId, query: 'alvo' });
    const scopes = r.results.map((x) => x.scope).sort();
    expect(scopes).toEqual(['personal', 'team']);
  });

  // (e) escrita no time exige write
  it('escrever no time exige access write (read → 403), mas pessoal funciona', async () => {
    const u = await writeUser('leitor');
    await grants.upsert(u.id, clientId, 'read');
    const tok = await newToken(u.id);

    await expect(
      memory.remember({ agentToken: tok, clientId, scope: 'team', text: 'nao pode' }),
    ).rejects.toThrow(ForbiddenException);

    const ok = await memory.remember({ agentToken: tok, clientId, scope: 'personal', text: 'pode' });
    expect(ok.scope).toBe('personal');

    // Ao tocar no time (recall lê pessoal+time), o grant do time sai como 'read'
    // (teto do acesso de leitura).
    await memory.recall({ agentToken: tok, clientId, query: 'pode' });
    const team = fake.grantsLog.find((g) => g.project === 'team');
    expect(team?.level).toBe('read');
  });

  it('token com escopo de cliente restrito → 403 fora do escopo', async () => {
    const u = await writeUser();
    const outro = randomUUID();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id, [outro]); // token preso em outro cliente
    await expect(
      memory.remember({ agentToken: tok, clientId, text: 'x' }),
    ).rejects.toThrow(ForbiddenException);
  });

  // ===== P4: captura automática (best-effort, escrita do portal) =============

  // (a) capture grava no projeto time com as entities sanitizadas
  it('capture: grava observação no projeto time com entities sanitizadas', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const out = await memory.capture({
      agentToken: tok,
      clientId,
      tool: 'consultar_nota',
      outcome: 'sucesso',
      entities: { numnota: 456, uf: 'SP' },
    });
    expect(out.ok).toBe(true);
    expect(fake.calls.write).toBe(1);

    // A página está no projeto `team` (recall marca a origem).
    const r = await memory.recall({ agentToken: tok, clientId, query: 'numnota' });
    expect(r.results).toHaveLength(1);
    expect(r.results[0].scope).toBe('team');
    expect(r.results[0].text).toContain('resultado: sucesso');
    expect(r.results[0].text).toContain('numnota: 456');
    expect(r.results[0].text).toContain('uf: SP');
  });

  // (b) entities com valor objeto/array/string-longa são DESCARTADAS
  it('capture: descarta objeto/array/string longa e mantém escalares curtos', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const out = await memory.capture({
      agentToken: tok,
      clientId,
      tool: 'processar',
      entities: {
        ok_str: 'curto',
        ok_num: 7,
        ok_bool: true,
        payload: { select: '*', from: 'TGFCAB' },
        lista: [1, 2, 3],
        longo: 'z'.repeat(100),
      },
    });
    expect(out.ok).toBe(true);

    const r = await memory.recall({ agentToken: tok, clientId, query: 'resultado' });
    expect(r.results).toHaveLength(1);
    const text = r.results[0].text;
    // escalares curtos mantidos
    expect(text).toContain('ok_str: curto');
    expect(text).toContain('ok_num: 7');
    expect(text).toContain('ok_bool: true');
    // descartados: objeto, array, string longa
    expect(text).not.toContain('payload');
    expect(text).not.toContain('lista');
    expect(text).not.toContain('longo');
    expect(text).not.toContain('TGFCAB');
    expect(text).not.toContain('z'.repeat(100));
  });

  // (c) usuário read-only não grava (ok:false)
  it('capture: usuário read-only não grava (ok:false)', async () => {
    const u = await writeUser('leitor');
    await grants.upsert(u.id, clientId, 'read');
    const tok = await newToken(u.id);

    const out = await memory.capture({
      agentToken: tok,
      clientId,
      tool: 'consultar',
      entities: { x: 1 },
    });
    expect(out.ok).toBe(false);
    expect(fake.calls.write).toBe(0);
  });

  // (d) não configurado => ok:false sem lançar
  it('capture: ai-memory desligado → ok:false sem lançar (no-op)', async () => {
    fake.on = false;
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const out = await memory.capture({ agentToken: tok, clientId, tool: 'x' });
    expect(out.ok).toBe(false);
    expect(fake.calls.write).toBe(0);
  });

  // (e) erro do client => ok:false (não lança)
  it('capture: erro do ai-memory → ok:false (best-effort, não propaga)', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    fake.writePage = async () => {
      throw new Error('boom');
    };

    const out = await memory.capture({
      agentToken: tok,
      clientId,
      tool: 'consultar',
      entities: { x: 1 },
    });
    expect(out.ok).toBe(false);
  });

  // ===== P5: consolidação por empresa (manutenção, ROOT token) ==============

  // (a) ai-memory não configurado => ok:false (sem lançar)
  it('consolidate: ai-memory desligado → ok:false (no-op, não lança)', async () => {
    fake.on = false;
    clientsFake.setMemoryEnabled(clientId, true); // feature ligada, mas client off
    const out = await memory.consolidate({ clientId });
    expect(out.ok).toBe(false);
    expect(out.skipped).toBeDefined();
    expect(fake.calls.consolidate).toBe(0);
  });

  // (b) feature de memória desligada => ok:false skipped
  it('consolidate: feature de memória desligada → ok:false skipped', async () => {
    clientsFake.setMemoryEnabled(clientId, false);
    const out = await memory.consolidate({ clientId });
    expect(out.ok).toBe(false);
    expect(out.skipped).toMatch(/desabilitada/);
    expect(fake.calls.consolidate).toBe(0);

    // empresa inexistente também é no-op (não lança)
    const semEmpresa = await memory.consolidate({ clientId: randomUUID() });
    expect(semEmpresa.ok).toBe(false);
    expect(fake.calls.consolidate).toBe(0);
  });

  // (c) feature ligada => consolida o projeto `team` e retorna ok:true
  it('consolidate: feature ligada → chama consolidate no projeto team e ok:true', async () => {
    clientsFake.setMemoryEnabled(clientId, true);
    const out = await memory.consolidate({ clientId });
    expect(out.ok).toBe(true);
    expect(fake.calls.consolidate).toBe(1);
    // auto_improve NÃO roda: poderia promover lição para escopo global/perfil (outras empresas)
    expect(fake.calls.autoImprove).toBe(0);
    // workspace = empresa; projeto = `team` (sem identidade de usuário)
    expect(fake.consolidateLog[0]).toEqual({ workspace: clientId, project: 'team' });
  });

  // (d) erro do client => ok:false (não lança)
  it('consolidate: erro do ai-memory → ok:false (best-effort, não propaga)', async () => {
    clientsFake.setMemoryEnabled(clientId, true);
    fake.consolidate = async () => {
      throw new Error('boom');
    };
    const out = await memory.consolidate({ clientId });
    expect(out.ok).toBe(false);
  });

  // ===== P6a: observação de sessão (best-effort, via /hook, ROOT token) ======

  // (a) observe chama client.observe com workspace=clientId, project='atividade'
  it('observe: emite observação com workspace=clientId, project=atividade e event/sessionId certos', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const out = await memory.observe({
      agentToken: tok,
      clientId,
      sessionId: 'sess-123',
      event: 'post-tool-use',
      tool: 'consultar_nota',
      entities: { numnota: 456, uf: 'SP' },
    });
    expect(out.ok).toBe(true);
    expect(fake.calls.observe).toBe(1);
    const logged = fake.observeLog[0];
    expect(logged.workspace).toBe(clientId);
    expect(logged.project).toBe('atividade');
    expect(logged.event).toBe('post-tool-use');
    expect(logged.sessionId).toBe('sess-123');
    expect(logged.tool).toBe('consultar_nota');
    expect(logged.entities).toEqual({ numnota: 456, uf: 'SP' });
  });

  // (b) não configurado => ok:false (sem chamar observe)
  it('observe: ai-memory desligado → ok:false (no-op, não lança)', async () => {
    fake.on = false;
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const out = await memory.observe({
      agentToken: tok,
      clientId,
      sessionId: 's',
      event: 'post-tool-use',
    });
    expect(out.ok).toBe(false);
    expect(fake.calls.observe).toBe(0);
  });

  // (c) token inválido (sem acesso ao clientId) => ok:false, sem chamar observe
  it('observe: identidade sem acesso ao clientId → ok:false (não emite)', async () => {
    const u = await writeUser();
    // usuário SEM concessão para este cliente → resolveIdentity nega (gate)
    const tok = await newToken(u.id);

    const out = await memory.observe({
      agentToken: tok,
      clientId,
      sessionId: 's',
      event: 'post-tool-use',
    });
    expect(out.ok).toBe(false);
    expect(fake.calls.observe).toBe(0);
  });

  // (d) entities sanitizadas (objeto/segredo/longa removidos; escalares curtos mantidos)
  it('observe: sanitiza entities (descarta objeto/array/string longa)', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'write');
    const tok = await newToken(u.id);

    const out = await memory.observe({
      agentToken: tok,
      clientId,
      sessionId: 's',
      event: 'post-tool-use',
      tool: 'processar',
      entities: {
        ok_str: 'curto',
        ok_num: 7,
        ok_bool: true,
        payload: { select: '*', from: 'TGFCAB' },
        lista: [1, 2, 3],
        longo: 'z'.repeat(100),
      },
    });
    expect(out.ok).toBe(true);
    const ent = fake.observeLog[0].entities!;
    expect(ent).toEqual({ ok_str: 'curto', ok_num: 7, ok_bool: true });
    expect(ent.payload).toBeUndefined();
    expect(ent.lista).toBeUndefined();
    expect(ent.longo).toBeUndefined();
  });

  // ===== P6c: atividade recente da empresa (best-effort, ROOT, projeto atividade) =====

  // (a) gate válido → títulos mapeados, escopo atividade, limit default 3
  it('recentActivity: devolve títulos dos resumos de sessão, escopo atividade', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'read'); // basta acesso de leitura
    const tok = await newToken(u.id);
    fake.activityHits = [
      { path: 'sessions/a.md', title: 'atividade ERP: mge_pref_salvar · chave=PRECALLSERV' },
      { path: 'sessions/b.md', title: 'atividade ERP: mge_nota_incluir · nuNota=456' },
    ];

    const out = await memory.recentActivity({ agentToken: tok, clientId });
    expect(out.items).toEqual([
      'atividade ERP: mge_pref_salvar · chave=PRECALLSERV',
      'atividade ERP: mge_nota_incluir · nuNota=456',
    ]);
    expect(fake.activityLog[0].workspace).toBe(clientId);
    expect(fake.activityLog[0].project).toBe('atividade');
    expect(fake.activityLog[0].limit).toBe(3);
  });

  // (b) limit é capado em [1,5]
  it('recentActivity: limit é capado em [1,5]', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'read');
    const tok = await newToken(u.id);
    fake.activityHits = [];
    await memory.recentActivity({ agentToken: tok, clientId, limit: 99 });
    expect(fake.activityLog.at(-1)!.limit).toBe(5);
    await memory.recentActivity({ agentToken: tok, clientId, limit: 0 });
    expect(fake.activityLog.at(-1)!.limit).toBe(1);
  });

  // (c) não configurado → items vazio, sem ler
  it('recentActivity: ai-memory desligado → vazio (no-op)', async () => {
    fake.on = false;
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'read');
    const tok = await newToken(u.id);
    fake.activityLog = [];
    const out = await memory.recentActivity({ agentToken: tok, clientId });
    expect(out.items).toEqual([]);
    expect(fake.activityLog.length).toBe(0);
  });

  // (d) identidade sem acesso ao clientId → vazio (gate), sem ler
  it('recentActivity: sem acesso ao clientId → vazio (gate)', async () => {
    const u = await writeUser();
    const tok = await newToken(u.id); // sem grant
    fake.activityLog = [];
    const out = await memory.recentActivity({ agentToken: tok, clientId });
    expect(out.items).toEqual([]);
    expect(fake.activityLog.length).toBe(0);
  });

  // (e) títulos vazios/brancos são descartados
  it('recentActivity: descarta títulos vazios/brancos', async () => {
    const u = await writeUser();
    await grants.upsert(u.id, clientId, 'read');
    const tok = await newToken(u.id);
    fake.activityHits = [
      { path: 'sessions/a.md', title: '  ' },
      { path: 'sessions/b.md', title: 'atividade ERP: mge_x' },
      { path: 'sessions/c.md' } as MemoryRecord,
    ];
    const out = await memory.recentActivity({ agentToken: tok, clientId });
    expect(out.items).toEqual(['atividade ERP: mge_x']);
  });

  // ───────────── isolamento entre empresas (P1) ─────────────
  describe('isolamento: a fachada não confia no gateway', () => {
    it('empresa inativa, inexistente ou com memória desligada → recusa, mesmo para admin', async () => {
      const admin = await users.create({ username: 'adm-iso', password: 'senha-forte1', role: 'admin' });
      const tok = await newToken(admin.id);
      const ghost = randomUUID(); // não existe
      await expect(memory.remember({ agentToken: tok, clientId: ghost, text: 'x' })).rejects.toThrow(/inexistente/);
      clientsFake.set(clientId, { active: false, features: { memory: { enabled: true } } });
      await expect(memory.recall({ agentToken: tok, clientId, query: 'x' })).rejects.toThrow(/inativo/);
      clientsFake.set(clientId, { active: true, features: { memory: { enabled: false } } });
      await expect(memory.recall({ agentToken: tok, clientId, query: 'x' })).rejects.toThrow(/desligada/);
      expect(fake.calls.write ?? 0).toBe(0);
    });

    it('empresa "só login" recusa token fixo também na memória', async () => {
      clientsFake.set(clientId, { features: { memory: { enabled: true }, security: { oauthOnly: true } } });
      const u = await writeUser();
      await grants.upsert(u.id, clientId, 'write');
      await expect(memory.remember({ agentToken: await newToken(u.id), clientId, text: 'x' })).rejects.toThrow(/só aceita/);
    });

    it('usuário da Zapi não lê a memória da Social (concessão só na Zapi)', async () => {
      const social = clientId;
      const zapi = randomUUID();
      clientsFake.setMemoryEnabled(zapi, true);
      const u = await writeUser();
      await grants.upsert(u.id, zapi, 'write');
      const tok = await newToken(u.id);
      await expect(memory.recall({ agentToken: tok, clientId: social, query: 'x' })).rejects.toThrow(/sem concessão/);
      // e um token com escopo só da Zapi também não, mesmo com concessão nas duas
      await grants.upsert(u.id, social, 'read');
      const scoped = await newToken(u.id, [zapi]);
      await expect(memory.recall({ agentToken: scoped, clientId: social, query: 'x' })).rejects.toThrow(/escopo/);
    });

    it('se a restrição do projeto falhar, a página gravada é desfeita (nada fica aberto)', async () => {
      const u = await writeUser();
      await grants.upsert(u.id, clientId, 'write');
      const tok = await newToken(u.id);
      fake.ensureProjectRestricted = async () => { throw new Error('ai-memory fora'); };
      await expect(memory.remember({ agentToken: tok, clientId, text: 'segredo da social' })).rejects.toBeDefined();
      expect(fake.calls.write).toBe(1);
      expect(fake.calls.del).toBe(1);
    });

    it('observe torna o projeto atividade privado', async () => {
      const u = await writeUser();
      await grants.upsert(u.id, clientId, 'write');
      const seen: string[] = [];
      const orig = fake.ensureProjectRestricted.bind(fake);
      fake.ensureProjectRestricted = async (w: string, p: string) => { seen.push(`${w}/${p}`); return orig(w, p); };
      await memory.observe({ agentToken: await newToken(u.id), clientId, sessionId: 's1', event: 'tool', tool: 'mge_crud_find' });
      expect(seen).toContain(`${clientId}/atividade`);
    });

    it('briefing não devolve seções globais nem de perfil', () => {
      const out = AiMemoryScope.onlyTenant({ pages: [1], global_scope_hits: [2], profile_digest: 'x', other_projects: [3] }) as Record<string, unknown>;
      expect(Object.keys(out)).toEqual(['pages']);
    });
  });
});
