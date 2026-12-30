import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { AlcanceService } from '../alcance/alcance.service';
import { StoreService } from '../store/store.service';
import { AuditService } from './audit.service';
import { ApiLogService } from './api-log.service';
import { RetentionService } from './retention.service';
import type {
  ClientTestRecord,
  ClientToolSnapshot,
} from '../clients/clients.service';
import { AgentTokenRecord, nomeDoToken } from '../tokens/token.types';
import type { OauthClientRecord, OauthTokenRecord } from '../oauth/oauth.types';

/** Token de um evento, legível: nome dado pela pessoa ou nome do conector. */
interface AuditTokenInfo {
  kind: 'agent' | 'oauth';
  name: string;
  readOnly: boolean;
}

const TESTS = 'client_tests';
const SNAPSHOTS = 'client_tool_snapshots';

function num(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Teto da contagem do gerente: já filtrada, só com os eventos que ele pode ver. */
const CONTAGEM_GERENTE = 100_000;

/** Painel de segurança: log de API (só admin), auditoria e testes (gerente: só o alcance dele). */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('audit')
export class AuditController {
  constructor(
    private readonly store: StoreService,
    private readonly audit: AuditService,
    private readonly apiLog: ApiLogService,
    private readonly retention: RetentionService,
    private readonly alcance: AlcanceService,
  ) {}

  /** Eventos que a pessoa pode ver, do mais novo ao mais antigo. */
  private async eventosDe(ator: AuthUser, limite: number) {
    const [pessoas, clientes] = await Promise.all([this.alcance.pessoas(ator), this.alcance.clientes(ator)]);
    if (!pessoas || !clientes) return this.audit.recent(limite);
    // o corte pelo limite vem depois do filtro: o movimento de fora não esconde o que ele pode ver
    return this.alcance.filtrarEventos(ator, await this.audit.recent(limite, { atores: [...pessoas], clientes: [...clientes.keys()] }));
  }

  private async doAlcance<T extends { clientId: string }>(ator: AuthUser, rows: T[]): Promise<T[]> {
    const meus = await this.alcance.clientes(ator);
    return meus ? rows.filter((r) => meus.has(r.clientId)) : rows;
  }

  @Get('api-log')
  async apiLogList(
    @Query('limit') limit?: string,
    @Query('method') method?: string,
    @Query('status') status?: string,
    @Query('statusClass') statusClass?: string,
    @Query('userId') userId?: string,
    @Query('q') q?: string,
  ) {
    return this.apiLog.query({
      limit: num(limit),
      method,
      status: num(status),
      statusClass: num(statusClass),
      userId,
      q,
    });
  }

  /**
   * Eventos de auditoria com o token identificado pelo nome que a pessoa deu
   * (token de agente) ou pelo conector OAuth — o id cru não diz nada a quem lê.
   */
  @Get('events')
  @Roles('admin', 'gerente')
  async events(@CurrentUser() ator: AuthUser, @Query('limit') limit?: string) {
    const [rows, meus, cita, agentTokens, oauthTokens, oauthClients] = await Promise.all([
      this.eventosDe(ator, Math.min(num(limit) ?? 200, 5000)),
      this.alcance.clientes(ator),
      this.alcance.citaDeFora(ator),
      this.store.readAll<AgentTokenRecord>('agent_tokens'),
      this.store.readAll<OauthTokenRecord>('oauth_tokens'),
      this.store.readAll<OauthClientRecord>('oauth_clients'),
    ]);
    // o nome do token é texto livre, e o do WhatsApp traz o da empresa
    const visivel = (nome: string, generico: string) => (cita?.(nome) ? generico : nome);
    const connector = new Map(oauthClients.map((c) => [c.id, c.clientName]));
    const tokens = new Map<string, AuditTokenInfo>();
    for (const t of agentTokens) {
      tokens.set(t.id, { kind: 'agent', name: visivel(nomeDoToken(t, meus), 'token'), readOnly: t.maxAccess === 'read' });
    }
    for (const t of oauthTokens) {
      tokens.set(t.id, {
        kind: 'oauth',
        name: visivel(connector.get(t.oauthClientId) ?? 'conector OAuth', 'conector OAuth'),
        readOnly: t.maxAccess === 'read',
      });
    }
    return rows.map((r) => ({ ...r, token: r.tokenId ? tokens.get(r.tokenId) ?? null : null }));
  }

  /** Histórico de testes dos clientes (admin: todos) + snapshots atuais. */
  @Get('tests')
  @Roles('admin', 'gerente')
  async tests(@CurrentUser() ator: AuthUser, @Query('limit') limit?: string) {
    const cap = num(limit) ?? 300;
    const [tests, snapshots] = await Promise.all([
      this.store.readAll<ClientTestRecord>(TESTS).then((r) => this.doAlcance(ator, r)),
      this.store.readAll<ClientToolSnapshot>(SNAPSHOTS).then((r) => this.doAlcance(ator, r)),
    ]);
    const history = tests
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, cap);
    return { history, snapshots };
  }

  /** Metadados de retenção + contagens (para o cabeçalho do painel). */
  @Get('retention')
  @Roles('admin', 'gerente')
  async retentionInfo(@CurrentUser() ator: AuthUser) {
    const info = this.retention.info();
    if (ator.role !== 'admin') {
      const [eventos, tests] = await Promise.all([
        this.eventosDe(ator, CONTAGEM_GERENTE),
        this.store.readAll<ClientTestRecord>(TESTS).then((r) => this.doAlcance(ator, r)),
      ]);
      return { ...info, counts: { audit: eventos.length, tests: tests.length } };
    }
    // count() não lê o conteúdo: com retenção por tempo a auditoria passa de 5.000 linhas
    const [apiLogCount, auditCount, testCount] = await Promise.all([
      this.apiLog.count(),
      this.store.count('audit'),
      this.store.count(TESTS),
    ]);
    return {
      ...info,
      counts: {
        apiLog: apiLogCount,
        audit: auditCount,
        tests: testCount,
      },
    };
  }
}
