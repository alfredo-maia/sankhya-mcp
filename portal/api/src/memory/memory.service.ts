import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TokensService } from '../tokens/tokens.service';
import { OauthService } from '../oauth/oauth.service';
import { GrantsService } from '../grants/grants.service';
import { UsersService } from '../users/users.service';
import { VaultService } from '../vault/vault.service';
import { StoreService } from '../store/store.service';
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
 * (nunca em claro). `workspaces` registra para quais empresas já provisionamos
 * projetos/grants (idempotência entre reinícios); cada item é `clientId:teamLevel`.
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
@Injectable()
export class MemoryService {
  // Cache em processo: evita bater no admin do ai-memory a cada chamada.
  private readonly keyCache = new Map<string, string>(); // userId -> aim_
  private readonly provisioned = new Map<string, Set<string>>(); // userId -> {clientId:level}

  constructor(
    private readonly tokens: TokensService,
    private readonly oauth: OauthService,
    private readonly grants: GrantsService,
    private readonly users: UsersService,
    private readonly vault: VaultService,
    private readonly store: StoreService,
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

    if (agentToken) {
      const t = await this.tokens.verifyAndTouch(agentToken);
      if (!t) throw new UnauthorizedException('token de agente inválido ou expirado');
      if (t.clientIds && !t.clientIds.includes(clientId)) {
        throw new ForbiddenException('cliente fora do escopo do token');
      }
      userId = t.userId;
      cap = t.maxAccess ?? null;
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

    return { userId, access: capAccess(access, cap) };
  }

  // ======================================================================
  // ===== Tenant (provisionamento idempotente + cacheado) ================
  // ======================================================================

  /**
   * Garante o tenant do usuário na empresa (workspace=clientId):
   *  - usuário humano no ai-memory + chave `aim_` (criada 1x, cifrada no Vault);
   *  - projeto pessoal `user-<userId>` restricted + grant write ao usuário;
   *  - projeto `team` restricted + grant (write se access==='write', senão read).
   * Idempotente: reusa a chave do Store e pula projetos já provisionados.
   */
  private async ensureTenant(userId: string, clientId: string, access: Access): Promise<Tenant> {
    const workspace = clientId;
    const personalProject = `user-${userId}`;
    const teamProject = 'team';
    const teamLevel: MemoryLevel = access === 'write' ? 'write' : 'read';

    const { username, aimKey } = await this.ensureCredential(userId);

    const marker = `${clientId}:${teamLevel}`;
    const already = this.provisioned.get(userId);
    if (!already || !already.has(marker)) {
      await this.client.ensureProjectRestricted(workspace, personalProject);
      await this.client.grant(username, workspace, personalProject, 'write');
      await this.client.ensureProjectRestricted(workspace, teamProject);
      await this.client.grant(username, workspace, teamProject, teamLevel);
      await this.recordWorkspace(userId, marker);
      const set = this.provisioned.get(userId) ?? new Set<string>();
      set.add(marker);
      this.provisioned.set(userId, set);
    }

    return { workspace, personalProject, teamProject, username, aimKey };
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

  private projectFor(t: Tenant, scope: MemoryScope): string {
    return scope === 'team' ? t.teamProject : t.personalProject;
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
    const tenant = await this.ensureTenant(id.userId, input.clientId, id.access);

    const title = input.text.split('\n')[0].slice(0, 80).trim() || 'nota';
    const path = `notes/mem-${Date.now()}-${randomUUID().slice(0, 8)}.md`;
    const body = `# ${title}\n\n${input.text}`;

    const out = await this.wrap(() =>
      this.client.writePage(tenant.aimKey, {
        workspace: tenant.workspace,
        project: this.projectFor(tenant, scope),
        path,
        body,
      }),
    );
    return { id: out.path, scope };
  }

  /** Busca na memória: mescla pessoal + time marcando a origem. */
  async recall(
    input: IdentityInput & { query: string; limit?: number },
  ): Promise<{ results: Array<MemoryRecord & { scope: MemoryScope }> }> {
    this.ensureConfigured();
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId, id.access);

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
      ...personal.map((r) => ({ ...r, scope: 'personal' as const })),
      ...team.map((r) => ({ ...r, scope: 'team' as const })),
    ];
    return { results };
  }

  /** Apaga uma página pelo id (path). Pessoal sempre; time só com write. */
  async forget(
    input: IdentityInput & { id: string; scope?: MemoryScope },
  ): Promise<{ id: string; deleted: boolean; scope: MemoryScope }> {
    this.ensureConfigured();
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId, id.access);

    const scope: MemoryScope = input.scope ?? 'personal';
    if (scope === 'team' && id.access !== 'write') {
      throw new ForbiddenException('remoção no time exige concessão de escrita');
    }
    const out = await this.wrap(() =>
      this.client.deletePage(tenant.aimKey, {
        workspace: tenant.workspace,
        project: this.projectFor(tenant, scope),
        path: input.id,
      }),
    );
    return { id: out.path, deleted: out.deleted, scope };
  }

  /** Lista as páginas mais recentes de um escopo. */
  async list(
    input: IdentityInput & { scope?: MemoryScope; limit?: number },
  ): Promise<{ scope: MemoryScope; items: MemoryRecord[] }> {
    this.ensureConfigured();
    const scope: MemoryScope = input.scope ?? 'personal';
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId, id.access);

    const items = await this.wrap(() =>
      this.client.list(tenant.aimKey, {
        workspace: tenant.workspace,
        project: this.projectFor(tenant, scope),
        limit: input.limit,
      }),
    );
    return { scope, items };
  }

  /** Snapshot (briefing) do escopo pessoal por default. `maxChars` trunca a saída. */
  async briefing(
    input: IdentityInput & { scope?: MemoryScope; maxChars?: number },
  ): Promise<{ scope: MemoryScope; briefing: unknown }> {
    this.ensureConfigured();
    const scope: MemoryScope = input.scope ?? 'personal';
    const id = await this.resolveIdentity(input);
    const tenant = await this.ensureTenant(id.userId, input.clientId, id.access);

    let briefing = await this.wrap(() =>
      this.client.briefing(tenant.aimKey, {
        workspace: tenant.workspace,
        project: this.projectFor(tenant, scope),
      }),
    );
    if (input.maxChars && typeof briefing === 'string') {
      briefing = briefing.slice(0, input.maxChars);
    }
    return { scope, briefing };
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
