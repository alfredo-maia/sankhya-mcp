import { sessionExpiredFor } from '../clients/client.types';
import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { TokensService } from '../tokens/tokens.service';
import { OauthService } from '../oauth/oauth.service';
import { GrantsService } from '../grants/grants.service';
import { UsersService } from '../users/users.service';
import { VaultService } from '../vault/vault.service';
import { StoreService } from '../store/store.service';
import { ClientsService } from '../clients/clients.service';
import { Access, capAccess } from '../grants/grant.types';
import {
  AiMemoryClient,
  AiMemoryError,
  MemoryLevel,
  MemoryRecord,
} from './aimemory.client';
import { MemoryScope } from './dto';

/** Coleção do Store (doc por usuário) com a credencial `aim_` cifrada. */
const AIM = 'aim_credentials';

/**
 * Registro persistido por usuário. A chave `aim_` fica SEMPRE cifrada no Vault
 * (nunca em claro). `workspaces` guarda os markers de provisionamento já aplicados
 * (idempotência entre reinícios): `restrict:<ws>:<proj>` e `grant:<ws>:<proj>:<level>`.
 */
interface AimCredentialRecord {
  userId: string;
  username: string;
  aimKeyEnc: string;
  provisionedAt: string;
  workspaces: string[];
}

export interface Identity {
  userId: string;
  access: Access;
}

/** Item normalizado entregue ao gateway (recall/list). `id` é o PATH da página. */
export interface MemoryItem {
  id: string;
  text: string;
  scope: MemoryScope;
}

interface Tenant {
  workspace: string;
  personalProject: string;
  teamProject: string;
  username: string;
  aimKey: string;
}

export interface IdentityInput {
  agentToken?: string;
  oauthToken?: string;
  clientId: string;
}

/**
 * Fachada de memória por usuário+empresa sobre o `ai-memory`. Reusa o trio de
 * resolução de identidade do portal (tokens/oauth/grants/users), provisiona
 * automaticamente o tenant (workspace=empresa, projeto pessoal + time) e fala
 * com o ai-memory como o usuário. Tudo desligado sem `AI_MEMORY_ADMIN_TOKEN`.
 *
 * REGRAS: nunca loga token/aimKey; nunca grava segredo do ERP na memória; a
 * chave `aim_` vive cifrada no Vault.
 */
/** Filtro do que sai da memória para a empresa: nada de seções globais ou de perfil. */
export const AiMemoryScope = {
  onlyTenant(briefing: unknown): unknown {
    if (!briefing || typeof briefing !== 'object' || Array.isArray(briefing)) return briefing;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(briefing as Record<string, unknown>)) {
      if (/global|profile|perfil|other_projects|cross/i.test(k)) continue;
      out[k] = v;
    }
    return out;
  },
};

@Injectable()
export class MemoryService {
  // Cache em processo: evita bater no admin do ai-memory a cada chamada.
  private readonly keyCache = new Map<string, string>(); // userId -> aim_
  private readonly provisioned = new Map<string, Set<string>>(); // userId -> {markers}

  constructor(
    private readonly tokens: TokensService,
    private readonly oauth: OauthService,
    private readonly grants: GrantsService,
    private readonly users: UsersService,
    private readonly vault: VaultService,
    private readonly store: StoreService,
    private readonly clients: ClientsService,
    private readonly client: AiMemoryClient,
  ) {}

  // ======================================================================
  // ===== Identidade =====================================================
  // ======================================================================

  /** Resolve `{userId, access}` a partir de (agentToken|oauthToken, clientId). */
  async resolveIdentity(input: IdentityInput): Promise<Identity> {
    const { agentToken, oauthToken, clientId } = input;
    let userId: string;
    let cap: Access | null = null;
    let fixedToken = false;
    let sessionStartedAt: string | null = null;

    if (agentToken) {
      const t = await this.tokens.verifyAndTouch(agentToken);
      if (!t) throw new UnauthorizedException('token de agente inválido ou expirado');
      if (t.clientIds && !t.clientIds.includes(clientId)) {
        throw new ForbiddenException('cliente fora do escopo do token');
      }
      userId = t.userId;
      cap = t.maxAccess ?? null;
      fixedToken = t.purpose !== 'whatsapp';
    } else if (oauthToken) {
      const id = await this.oauth.verifyAccessToken(oauthToken);
      if (!id) throw new UnauthorizedException('token OAuth inválido ou expirado');
      if (id.clientId !== null && id.clientId !== clientId) {
        throw new ForbiddenException(
          'cliente selecionado difere do cliente autorizado neste token',
        );
      }
      userId = id.userId;
      cap = id.maxAccess;
      sessionStartedAt = id.sessionStartedAt;
    } else {
      throw new UnauthorizedException('informe agentToken ou oauthToken');
    }

    const user = await this.users.findById(userId);
    if (!user || !user.active) {
      throw new UnauthorizedException('usuário inexistente ou inativo');
    }

    let access: Access | null;
    if (user.role === 'admin') access = 'write';
    else access = await this.grants.accessOf(userId, clientId);
    if (!access) throw new ForbiddenException('sem concessão para este cliente');

    // A empresa precisa existir, estar ativa e ter a memória ligada; valem também as
    // regras de acesso dela ("só login" e prazo da sessão). Não confia no gateway.
    const client = await this.clients.findRecord(clientId);
    if (!client || !client.active) throw new ForbiddenException('cliente inexistente ou inativo');
    if (client.features?.memory?.enabled !== true) throw new ForbiddenException('memória desligada para esta empresa');
    if (fixedToken && client.features?.security?.oauthOnly) {
      throw new ForbiddenException('esta empresa só aceita agentes conectados por login');
    }
    if (sessionExpiredFor(sessionStartedAt, client.features ?? null)) {
      throw new UnauthorizedException('a sessão expirou para esta empresa');
    }

    return { userId, access: capAccess(access, cap) };
  }

  // ======================================================================
  // ===== Tenant (provisionamento idempotente + cacheado) ================
  // ======================================================================

  /**
   * Resolve o tenant do usuário na empresa (workspace=clientId): nomes dos projetos
   * (pessoal `user-<userId>` + `team`) + a credencial `aim_` (criada 1x, cifrada).
   *
   * NÃO provisiona projetos aqui: no ai-memory o projeto NASCE no 1º
   * `memory_write_page` do usuário (não há criação administrativa — `POST
   * /admin/projects` = 405). `restricted`/`grant` só valem depois que o projeto
   * existe. A ordem correta (write cria → restricted → grant) é aplicada por
   * operação em `restrictOnce`/`grantOnce`, chamadas de `remember`/`recall`/…
   */
  private async ensureTenant(userId: string, clientId: string): Promise<Tenant> {
    const workspace = clientId;
    const personalProject = `user-${userId}`;
    const teamProject = 'team';
    const { username, aimKey } = await this.ensureCredential(userId);
    return { workspace, personalProject, teamProject, username, aimKey };
  }

  /**
   * Executa uma op de provisionamento (admin, idempotente) no máximo uma vez por
   * `marker`, persistindo o marker no Store para sobreviver a reinícios. Só marca
   * como feito quando a op REALMENTE surtiu efeito (`applied===true`): um no-op por
   * "projeto ainda não existe" NÃO é marcado, para ser reaplicado quando existir.
   */
  private async onceIfApplied(
    userId: string,
    marker: string,
    fn: () => Promise<boolean>,
  ): Promise<void> {
    const already = this.provisioned.get(userId);
    if (already && already.has(marker)) return;
    const applied = await this.wrap(fn);
    if (!applied) return;
    const set = this.provisioned.get(userId) ?? new Set<string>();
    set.add(marker);
    this.provisioned.set(userId, set);
    await this.recordWorkspace(userId, marker);
  }

  /** Torna o projeto `restricted` (no máx. 1x). Chamar SEMPRE após o 1º write. */
  /** Torna o projeto privado; se não der, apaga a página recém-gravada e propaga o erro. */
  private async restrictOrRollback(userId: string, tenant: Tenant, project: string, path: string): Promise<void> {
    try {
      await this.restrictOnce(userId, tenant.workspace, project);
    } catch (e) {
      await this.client
        .deletePage(tenant.aimKey, { workspace: tenant.workspace, project, path })
        .catch(() => undefined);
      throw e;
    }
  }

  /** Projeto `atividade` da empresa privado (uma vez por processo, depois que existir). */
  private readonly activityRestricted = new Set<string>();
  private async restrictActivity(workspace: string): Promise<void> {
    if (this.activityRestricted.has(workspace)) return;
    const applied = await this.client.ensureProjectRestricted(workspace, 'atividade').catch(() => false);
    if (applied) this.activityRestricted.add(workspace);
  }

  private restrictOnce(userId: string, workspace: string, project: string): Promise<void> {
    return this.onceIfApplied(userId, `restrict:${workspace}:${project}`, () =>
      this.client.ensureProjectRestricted(workspace, project),
    );
  }

  /** Concede o nível ao usuário no projeto (no máx. 1x por nível). */
  private grantOnce(
    userId: string,
    username: string,
    workspace: string,
    project: string,
    level: MemoryLevel,
  ): Promise<void> {
    return this.onceIfApplied(userId, `grant:${workspace}:${project}:${level}`, () =>
      this.client.grant(username, workspace, project, level),
    );
  }

  /** Recupera (ou cria 1x) a credencial `aim_` do usuário; nunca em claro no Store. */
  private async ensureCredential(userId: string): Promise<{ username: string; aimKey: string }> {
    const cached = this.keyCache.get(userId);
    const existing = await this.readCredential(userId);
    if (existing) {
      const aimKey = cached ?? this.vault.decrypt(existing.aimKeyEnc);
      this.keyCache.set(userId, aimKey);
      // semeia o cache de provisionamento com o que o Store já sabe
      if (!this.provisioned.has(userId)) {
        this.provisioned.set(userId, new Set(existing.workspaces));
      }
      return { username: existing.username, aimKey };
    }

    const username = `portal-user-${userId}`;
    await this.client.ensureUser(username);
    const aimKey = await this.client.createApiKey(username, `portal-${userId}`);
    const rec: AimCredentialRecord = {
      userId,
      username,
      aimKeyEnc: this.vault.encrypt(aimKey),
      provisionedAt: new Date().toISOString(),
      workspaces: [],
    };
    await this.store.mutate<AimCredentialRecord, true>(AIM, (rows) => {
      // Corrida: se outro caller já criou, mantém o primeiro.
      if (rows.some((r) => r.userId === userId)) return { rows, result: true };
      return { rows: [...rows, rec], result: true };
    });
    this.keyCache.set(userId, aimKey);
    this.provisioned.set(userId, new Set());
    return { username, aimKey };
  }

  private async readCredential(userId: string): Promise<AimCredentialRecord | undefined> {
    const rows = await this.store.readAll<AimCredentialRecord>(AIM);
    return rows.find((r) => r.userId === userId);
  }

  private async recordWorkspace(userId: string, marker: string): Promise<void> {
    await this.store.mutate<AimCredentialRecord, true>(AIM, (rows) => {
      const idx = rows.findIndex((r) => r.userId === userId);
      if (idx < 0) return { rows, result: true };
      const next = [...rows];
      const ws = new Set(next[idx].workspaces);
      ws.add(marker);
      next[idx] = { ...next[idx], workspaces: [...ws] };
      return { rows: next, result: true };
    });
  }

  // ======================================================================
  // ===== Operações da fachada ===========================================
  // ======================================================================

  private ensureConfigured(): void {
    if (!this.client.configured()) {
      throw new ServiceUnavailableException('memória não configurada para este ambiente');
    }
  }

  /** ai-memory configurado neste ambiente (AI_MEMORY_ADMIN_TOKEN)? */
  configured(): boolean {
    return this.client.configured();
  }

  // ===== Escopo fechado (WhatsApp) ======================================
  // workspace/projeto montados SÓ pelo chamador interno (WaMemoryService), a partir de
  // identidade que o portal já confirmou. Nenhuma rota expõe estes parâmetros.

  /** Grava uma página no projeto privado do usuário (criador; fica `restricted`). */
  async writeScoped(userId: string, workspace: string, project: string, text: string): Promise<{ path: string }> {
    this.ensureConfigured();
    const { username, aimKey } = await this.ensureCredential(userId);
    // Lembrança curta e de uma linha: o título é a própria lembrança (é o que a listagem devolve).
    const title = text.replace(/\s+/g, ' ').trim().slice(0, 300) || 'nota';
    const path = `notes/mem-${Date.now()}-${randomUUID().slice(0, 8)}.md`;
    const out = await this.wrap(() =>
      this.client.writePage(aimKey, { workspace, project, path, body: `# ${title}\n` }),
    );
    const tenant: Tenant = { workspace, personalProject: project, teamProject: project, username, aimKey };
    await this.restrictOrRollback(userId, tenant, project, out.path);
    return { path: out.path };
  }

  /** Páginas mais recentes do projeto (texto sem marcação). Projeto inexistente → []. */
  async listScoped(userId: string, workspace: string, project: string, limit: number): Promise<{ path: string; text: string }[]> {
    this.ensureConfigured();
    const { aimKey } = await this.ensureCredential(userId);
    const records = await this.wrap(() => this.client.list(aimKey, { workspace, project, limit }));
    return records.map((r) => ({
      path: r.path,
      text: (typeof r.title === 'string' && r.title.trim() ? r.title : this.textOf(r)).replace(/<\/?mark>/g, '').trim(),
    }));
  }

  /** Apaga uma página do projeto. true = havia a página. */
  async deleteScoped(userId: string, workspace: string, project: string, path: string): Promise<boolean> {
    this.ensureConfigured();
    const { aimKey } = await this.ensureCredential(userId);
    const out = await this.wrap(() => this.client.deletePage(aimKey, { workspace, project, path }));
    return out.deleted;
  }

  private projectFor(t: Tenant, scope: MemoryScope): string {
    return scope === 'team' ? t.teamProject : t.personalProject;
  }

  /** Nível efetivo do usuário no projeto `team`: write se access write, senão read. */
  private teamLevel(access: Access): MemoryLevel {
    return access === 'write' ? 'write' : 'read';
  }

  /**
   * Normaliza os registros do ai-memory (`{id,path,title,snippet}`) no formato que
   * o gateway consome: `{id, text, scope}`. `id` é o PATH (o que `esquecer` recebe),
   * `text` é o snippet (ou título) já sem a marcação `<mark>` da busca.
   */
  private normalize(records: MemoryRecord[], scope: MemoryScope): MemoryItem[] {
    return records.map((r) => ({ id: r.path, text: this.textOf(r), scope }));
  }

  private textOf(r: MemoryRecord): string {
    const raw =
      typeof r.snippet === 'string'
        ? r.snippet
        : typeof r.title === 'string'
          ? r.title
          : '';
    return raw.replace(/<\/?mark>/g, '').trim();
  }

  /** Grava um texto na memória (pessoal por default; time exige access write). */
  async remember(
    input: IdentityInput & { scope?: MemoryScope; text: string },
  ): Promise<{ id: string; scope: MemoryScope }> {
    this.ensureConfigured();
    const scope: MemoryScope = input.scope ?? 'personal';
    const id = await this.resolveIdentity(input);
    if (scope === 'team' && id.access !== 'write') {
      throw new ForbiddenException('escrita no time exige concessão de escrita');
    }
    const tenant = await this.ensureTenant(id.userId, input.clientId);
    const project = this.projectFor(tenant, scope);

    // Time: o projeto pode já existir e estar `restricted` por outro criador — o
    // grant de escrita precisa vir ANTES do write (senão o não-criador é negado).
    // Se o projeto ainda não existe, o grant é no-op e este write o cria (criador).
    if (scope === 'team') {
      await this.grantOnce(id.userId, tenant.username, tenant.workspace, project, 'write');
    }

    const title = input.text.split('\n')[0].slice(0, 80).trim() || 'nota';
    const path = `notes/mem-${Date.now()}-${randomUUID().slice(0, 8)}.md`;
    const body = `# ${title}\n\n${input.text}`;

    const out = await this.wrap(() =>
      this.client.writePage(tenant.aimKey, {
        workspace: tenant.workspace,
        project,
        path,
        body,
      }),
    );
    // O write criou o projeto (se não existia) — torná-lo privado agora. Se a
    // restrição falhar, a página é desfeita: nada fica num projeto aberto.
    await this.restrictOrRollback(id.userId, tenant, project, out.path);
    return { id: out.path, scope };
  }

  /** Busca na memória: mescla pessoal + time marcando a origem. */
  async recall(
    input: IdentityInput & { query: string; limit?: number },
  ): Promise<{ results: MemoryItem[] }> {
    this.ensureConfigured();
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId);

    // O usuário é o CRIADOR do projeto pessoal (tem acesso sem grant). Para ler o
    // `team` (restricted), se ele já existe o usuário precisa de grant — concede o
    // nível efetivo antes de consultar (no-op se o time ainda não existe → []).
    await this.grantOnce(
      id.userId,
      tenant.username,
      tenant.workspace,
      tenant.teamProject,
      this.teamLevel(id.access),
    );

    const personal = await this.wrap(() =>
      this.client.query(tenant.aimKey, {
        workspace: tenant.workspace,
        project: tenant.personalProject,
        query: input.query,
        limit: input.limit,
      }),
    );
    const team = await this.wrap(() =>
      this.client.query(tenant.aimKey, {
        workspace: tenant.workspace,
        project: tenant.teamProject,
        query: input.query,
        limit: input.limit,
      }),
    );

    const results = [
      ...this.normalize(personal, 'personal'),
      ...this.normalize(team, 'team'),
    ];
    return { results };
  }

  /** Apaga uma página pelo id (path). Pessoal sempre; time só com write. */
  async forget(
    input: IdentityInput & { id: string; scope?: MemoryScope },
  ): Promise<{ id: string; deleted: boolean; scope: MemoryScope }> {
    this.ensureConfigured();
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId);

    const tryDelete = async (scope: MemoryScope): Promise<boolean> => {
      const project = this.projectFor(tenant, scope);
      if (scope === 'team') {
        await this.grantOnce(id.userId, tenant.username, tenant.workspace, project, 'write');
      }
      const out = await this.wrap(() =>
        this.client.deletePage(tenant.aimKey, {
          workspace: tenant.workspace,
          project,
          path: input.id,
        }),
      );
      return out.deleted;
    };

    // Escopo explícito: só ele (time exige escrita). Sem escopo: tenta pessoal e,
    // se não achou, o time (quando há escrita) — o id pode ser de qualquer um.
    // deleted=true só quando uma página foi REALMENTE removida (pre_checkpoint).
    const requested = input.scope;
    if (requested === 'team' && id.access !== 'write') {
      throw new ForbiddenException('remoção no time exige concessão de escrita');
    }
    const order: MemoryScope[] = requested
      ? [requested]
      : id.access === 'write'
        ? ['personal', 'team']
        : ['personal'];
    for (const scope of order) {
      if (await tryDelete(scope)) {
        return { id: input.id, deleted: true, scope };
      }
    }
    return { id: input.id, deleted: false, scope: requested ?? 'personal' };
  }

  /** Lista as páginas mais recentes de um escopo. */
  async list(
    input: IdentityInput & { scope?: MemoryScope; limit?: number },
  ): Promise<{ scope: MemoryScope; items: MemoryItem[] }> {
    this.ensureConfigured();
    const scope: MemoryScope = input.scope ?? 'personal';
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId);
    const project = this.projectFor(tenant, scope);

    if (scope === 'team') {
      await this.grantOnce(
        id.userId,
        tenant.username,
        tenant.workspace,
        project,
        this.teamLevel(id.access),
      );
    }
    const records = await this.wrap(() =>
      this.client.list(tenant.aimKey, {
        workspace: tenant.workspace,
        project,
        limit: input.limit,
      }),
    );
    return { scope, items: this.normalize(records, scope) };
  }

  /** Snapshot (briefing) do escopo pessoal por default. `maxChars` trunca a saída. */
  async briefing(
    input: IdentityInput & { scope?: MemoryScope; maxChars?: number },
  ): Promise<{ scope: MemoryScope; briefing: unknown }> {
    this.ensureConfigured();
    const scope: MemoryScope = input.scope ?? 'personal';
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId);
    const project = this.projectFor(tenant, scope);

    if (scope === 'team') {
      await this.grantOnce(
        id.userId,
        tenant.username,
        tenant.workspace,
        project,
        this.teamLevel(id.access),
      );
    }
    let briefing = await this.wrap(() =>
      this.client.briefing(tenant.aimKey, {
        workspace: tenant.workspace,
        project,
      }),
    );
    // Só o que é da empresa: seções globais e de perfil (de outros projetos) saem.
    briefing = AiMemoryScope.onlyTenant(briefing);
    // `memory_briefing` devolve um objeto estruturado (sem `maxChars`); se vier
    // string (ex.: variação futura), truncamos client-side.
    if (input.maxChars && typeof briefing === 'string') {
      briefing = briefing.slice(0, input.maxChars);
    }
    return { scope, briefing };
  }

  /**
   * CONSOLIDAÇÃO por empresa (manutenção server-side, best-effort). Manda o
   * ai-memory compilar as observações do time em páginas duráveis
   * (`memory_consolidate`) e, em seguida, propor lições (`memory_auto_improve`).
   *
   * É uma operação de MANUTENÇÃO: usa o ROOT token do client (não a chave `aim_`
   * de um usuário) e NÃO resolve identidade de agente. O projeto é derivado de
   * forma determinística, igual a `projectFor(tenant, 'team')`: workspace = a
   * empresa (clientId) e projeto = `team` (o mesmo projeto onde `remember(team)`
   * e `capture` gravam). Sem ensureTenant/credencial de usuário.
   *
   * DESLIGADO/no-op por default:
   *  - sem `AI_MEMORY_ADMIN_TOKEN` (client não configurado) → `{ ok:false }`;
   *  - empresa sem `features.memory.enabled === true` → `{ ok:false, skipped }`.
   * NUNCA lança: qualquer erro do ai-memory vira `{ ok:false }` (best-effort).
   */
  async consolidate(input: { clientId: string }): Promise<{ ok: boolean; skipped?: string }> {
    // ai-memory desligado neste ambiente → no-op (não lança).
    if (!this.client.configured()) return { ok: false, skipped: 'não configurado' };

    // Gate por empresa: só consolida quem tem a feature de memória ligada.
    const rec = await this.clients.findRecord(input.clientId);
    if (!rec) return { ok: false, skipped: 'cliente inexistente' };
    if (rec.features?.memory?.enabled !== true) {
      return { ok: false, skipped: 'memória desabilitada' };
    }

    // Projeto team derivado sem identidade de usuário (manutenção com root):
    // workspace = empresa; projeto = `team` (mesmo de projectFor(_, 'team')).
    const workspace = input.clientId;
    const teamProject = 'team';
    try {
      const res = await this.client.consolidate(workspace, teamProject);
      // auto_improve NÃO roda: ele pode promover lições para o escopo global ou de
      // perfil, que outras empresas leem. Isolamento entre empresas vem antes.
      // not-found no consolidate (time nunca escrito) → no-op neutro.
      if (res.skipped) return { ok: false, skipped: res.skipped };
      return { ok: true };
    } catch {
      // best-effort: erro de transporte/tool do ai-memory não propaga.
      return { ok: false };
    }
  }

  /**
   * Captura automática de atividade (escrita do portal, best-effort). Grava uma
   * OBSERVAÇÃO curta e estrutural no projeto `team`. NUNCA lança: capture jamais
   * deve quebrar o fluxo do agente, então qualquer falha (não configurado,
   * identidade inválida, read-only, erro do ai-memory) vira `{ ok: false }`.
   *
   * O path é determinístico por dia + ferramenta + hash das entities sanitizadas,
   * para DEDUP natural do ai-memory (a mesma atividade no mesmo dia sobrescreve a
   * mesma página, em vez de acumular ruído).
   */
  async capture(
    input: IdentityInput & {
      tool: string;
      outcome?: string;
      entities?: Record<string, unknown>;
    },
  ): Promise<{ ok: boolean }> {
    try {
      // ai-memory desligado neste ambiente → no-op silencioso (não lança).
      if (!this.client.configured()) return { ok: false };

      const id = await this.resolveIdentity(input);
      // Escrita no time exige 'write'; usuário read-only NÃO grava.
      if (id.access !== 'write') return { ok: false };

      const tenant = await this.ensureTenant(id.userId, input.clientId);
      const project = this.projectFor(tenant, 'team');
      // Grant de escrita no time ANTES do write (igual a remember/forget time).
      await this.grantOnce(id.userId, tenant.username, tenant.workspace, project, 'write');

      const tool = input.tool.slice(0, 80).trim() || 'tool';
      const outcome = (input.outcome ?? '').slice(0, 40).trim() || 'ok';
      const entities = this.sanitizeEntities(input.entities);

      const day = new Date().toISOString().slice(0, 10); // yyyy-mm-dd (UTC)
      const hash = this.hashEntities(tool, entities);
      const path = `observations/${day}/${this.slug(tool)}-${hash}.md`;

      const lines = [`# ${tool}`, '', `- resultado: ${outcome}`];
      for (const [k, v] of Object.entries(entities)) lines.push(`- ${k}: ${v}`);
      const body = lines.join('\n');

      await this.client.writePage(tenant.aimKey, {
        workspace: tenant.workspace,
        project,
        path,
        body,
      });
      // O write pode ter criado o projeto time — torná-lo privado (no máx. 1x); se
      // falhar, a observação é desfeita.
      await this.restrictOrRollback(id.userId, tenant, project, path);
      return { ok: true };
    } catch {
      // best-effort: nunca propaga (nem 502, nem 401/403) — capture é silenciosa.
      return { ok: false };
    }
  }

  /**
   * OBSERVAÇÃO de sessão (ingestão leve, best-effort). Emite uma observação no
   * projeto `atividade` da empresa via `/hook` do ai-memory — é o que alimenta a
   * consolidação por LLM (observações de sessão). NUNCA lança: qualquer falha
   * (não configurado, identidade inválida, erro do ai-memory) vira `{ ok:false }`.
   *
   * IDENTIDADE = só GATE: `resolveIdentity` confirma que o token é válido e tem
   * acesso ao `clientId` (impede uma empresa injetar observação em outra). Basta
   * um acesso válido (read|write): observar é leve e de alta frequência, não é uma
   * escrita de conteúdo do usuário.
   *
   * WORKSPACE = LAZY (sem `ensureTenant`): observe usa o ROOT token (não a chave
   * `aim_` do usuário), então não precisa provisionar credencial. O workspace da
   * empresa já existe quando ela usou memória, e o `/hook` cria o projeto
   * `atividade` sob ele se faltar. Evitamos o custo de `ensureTenant` nesse
   * caminho de alta frequência.
   */
  async observe(
    input: IdentityInput & {
      sessionId: string;
      event: string;
      tool?: string;
      entities?: Record<string, unknown>;
    },
  ): Promise<{ ok: boolean }> {
    try {
      // ai-memory desligado neste ambiente → no-op silencioso (não lança).
      if (!this.client.configured()) return { ok: false };

      // GATE: token válido + acesso ao clientId. Inválido → não grava (ok:false).
      await this.resolveIdentity(input);

      // Sanitiza server-side também (defesa em profundidade): só escalares curtos;
      // objeto/array/string longa/vazia são DESCARTADOS antes de sair do portal.
      const entities = this.sanitizeEntities(input.entities);

      // O projeto `atividade` também é privado (só a manutenção com root o lê).
      await this.restrictActivity(input.clientId);
      const out = await this.client.observe({
        workspace: input.clientId,
        project: 'atividade',
        event: input.event,
        sessionId: input.sessionId,
        tool: input.tool,
        entities,
      });
      return { ok: !!out.ok };
    } catch {
      // best-effort: nunca propaga (nem 401/403, nem erro do ai-memory).
      return { ok: false };
    }
  }

  /**
   * ATIVIDADE RECENTE da empresa (P6c, leitura best-effort para o briefing).
   * Devolve os títulos dos últimos RESUMOS DE SESSÃO do projeto `atividade`
   * (gerados pela consolidação por sessão do P6b) — ex.: `atividade ERP:
   * mge_pref_salvar · chave=PRECALLSERV`. Alimenta um bloco curto na abertura
   * da sessão, dando continuidade ("o que foi feito recentemente").
   *
   * IDENTIDADE = só GATE (igual a observe): confirma token válido + acesso ao
   * clientId; impede uma empresa ler a atividade de outra. LAZY/ROOT: lê com o
   * ROOT token (atividade é gerido pelo /hook, não tem chave `aim_` de usuário);
   * sem ensureTenant. NUNCA lança → `{ items: [] }` em qualquer falha.
   */
  async recentActivity(
    input: IdentityInput & { limit?: number },
  ): Promise<{ items: string[] }> {
    try {
      if (!this.client.configured()) return { items: [] };
      // GATE: token válido + acesso ao clientId (inválido → sem itens).
      await this.resolveIdentity(input);
      const limit = Math.min(Math.max(input.limit ?? 3, 1), 5);
      const recs = await this.client.recentActivityRoot(input.clientId, 'atividade', limit);
      const items = recs
        .map((r) => String((r as Record<string, unknown>).title ?? '').replace(/\s+/g, ' ').trim())
        .filter((t) => t.length > 0)
        .slice(0, limit);
      return { items };
    } catch {
      // best-effort: o briefing nunca pode quebrar a abertura da sessão.
      return { items: [] };
    }
  }

  /**
   * Sanitiza as entities para captura: aceita SÓ pares cujo valor seja escalar
   * curto (string<=60 chars / number finito / boolean). DESCARTA objeto, array,
   * null e string longa — nunca entra SQL, payload, texto livre ou credencial.
   * Limita a no máximo 8 chaves (as primeiras na ordem de inserção).
   */
  private sanitizeEntities(
    entities?: Record<string, unknown>,
  ): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    if (!entities || typeof entities !== 'object') return out;
    const MAX_KEYS = 8;
    const MAX_STR = 60;
    for (const [rawKey, v] of Object.entries(entities)) {
      if (Object.keys(out).length >= MAX_KEYS) break;
      if (typeof rawKey !== 'string') continue;
      const key = rawKey.slice(0, 40).trim();
      if (!key) continue;
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[key] = v;
      } else if (typeof v === 'boolean') {
        out[key] = v;
      } else if (typeof v === 'string') {
        const s = v.trim();
        if (s.length > 0 && s.length <= MAX_STR) out[key] = s;
        // string vazia ou longa → descartada
      }
      // objeto / array / null / undefined / function → descartado
    }
    return out;
  }

  /** Hash curto (8 hex) determinístico de tool + entities (chaves ordenadas). */
  private hashEntities(
    tool: string,
    entities: Record<string, string | number | boolean>,
  ): string {
    const canon = Object.keys(entities)
      .sort()
      .map((k) => `${k}=${entities[k]}`)
      .join('&');
    return createHash('sha256').update(`${tool}\n${canon}`).digest('hex').slice(0, 8);
  }

  /** Normaliza um nome de ferramenta para um segmento de path seguro. */
  private slug(tool: string): string {
    return (
      tool
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'tool'
    );
  }

  /** Converte erros de transporte do ai-memory em 502 (nunca 500 cru). */
  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AiMemoryError) {
        throw new BadGatewayException(`ai-memory: ${e.message}`);
      }
      throw e;
    }
  }
}
