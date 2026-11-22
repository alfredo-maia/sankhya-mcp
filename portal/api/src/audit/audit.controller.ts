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

  @Get('events')
  async events(@Query('limit') limit?: string) {
    return this.audit.recent(num(limit) ?? 200);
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
    const [apiLogCount, auditRows, testRows] = await Promise.all([
      this.apiLog.count(),
      this.store.readAll<unknown>('audit'),
      this.store.readAll<unknown>(TESTS),
    ]);
    return {
      ...info,
      counts: {
        apiLog: apiLogCount,
        audit: auditRows.length,
        tests: testRows.length,
      },
    };
  }
}
