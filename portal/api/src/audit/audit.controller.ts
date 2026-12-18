import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { StoreService } from '../store/store.service';
import { AuditService } from './audit.service';
import { ApiLogService } from './api-log.service';
import { RetentionService } from './retention.service';
import type {
  ClientTestRecord,
  ClientToolSnapshot,
} from '../clients/clients.service';
import type { AgentTokenRecord } from '../tokens/token.types';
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

/** Painel de segurança (somente admin): log de API, auditoria e testes. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('audit')
export class AuditController {
  constructor(
    private readonly store: StoreService,
    private readonly audit: AuditService,
    private readonly apiLog: ApiLogService,
    private readonly retention: RetentionService,
  ) {}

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
  async events(@Query('limit') limit?: string) {
    const [rows, agentTokens, oauthTokens, oauthClients] = await Promise.all([
      this.audit.recent(Math.min(num(limit) ?? 200, 5000)),
      this.store.readAll<AgentTokenRecord>('agent_tokens'),
      this.store.readAll<OauthTokenRecord>('oauth_tokens'),
      this.store.readAll<OauthClientRecord>('oauth_clients'),
    ]);
    const connector = new Map(oauthClients.map((c) => [c.id, c.clientName]));
    const tokens = new Map<string, AuditTokenInfo>();
    for (const t of agentTokens) {
      tokens.set(t.id, { kind: 'agent', name: t.name, readOnly: t.maxAccess === 'read' });
    }
    for (const t of oauthTokens) {
      tokens.set(t.id, {
        kind: 'oauth',
        name: connector.get(t.oauthClientId) ?? 'conector OAuth',
        readOnly: t.maxAccess === 'read',
      });
    }
    return rows.map((r) => ({ ...r, token: r.tokenId ? tokens.get(r.tokenId) ?? null : null }));
  }

  /** Histórico de testes de TODOS os clientes + snapshots atuais. */
  @Get('tests')
  async tests(@Query('limit') limit?: string) {
    const cap = num(limit) ?? 300;
    const [tests, snapshots] = await Promise.all([
      this.store.readAll<ClientTestRecord>(TESTS),
      this.store.readAll<ClientToolSnapshot>(SNAPSHOTS),
    ]);
    const history = tests
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, cap);
    return { history, snapshots };
  }

  /** Metadados de retenção + contagens (para o cabeçalho do painel). */
  @Get('retention')
  async retentionInfo() {
    const info = this.retention.info();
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
