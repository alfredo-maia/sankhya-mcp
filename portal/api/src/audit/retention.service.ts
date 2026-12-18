import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { AUDIT, auditRetentionDays } from './audit.service';

// Coleções podadas por tempo e o campo ISO que carimba cada linha.
// client_tool_snapshots NÃO entra: guarda o "último" snapshot por cliente.
// A auditoria ('audit') tem retenção própria, mais longa (ver sweep e audit.service.ts).
const PRUNABLE: { collection: string; field: string }[] = [
  { collection: 'api_log', field: 'at' },
  { collection: 'client_tests', field: 'at' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function retentionDays(): number {
  const raw = Number(process.env.PORTAL_LOG_RETENTION_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : 30;
}

/**
 * Varredura de retenção: apaga, a cada 24h (e no boot), tudo com mais de
 * N dias (padrão 30) no log de API e nos testes; a auditoria guarda por mais tempo
 * (padrão 180 dias) e as chamadas de ferramenta, 90. Timer com unref()
 * para não segurar o processo; limpo no shutdown.
 */
@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('RetentionService');
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly store: StoreService) {}

  async onModuleInit(): Promise<void> {
    // Não segura o boot: a primeira poda roda em segundo plano (o health check do
    // deploy espera a API responder; com o api_log grande a poda passava de 60 s).
    void this.sweep().catch((e) =>
      this.log.warn(`sweep inicial falhou: ${e?.message ?? e}`),
    );
    this.timer = setInterval(() => {
      void this.sweep().catch((e) =>
        this.log.warn(`sweep periódico falhou: ${e?.message ?? e}`),
      );
    }, DAY_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Remove linhas mais antigas que o corte e retorna quantas sobraram por coleção. */
  async sweep(): Promise<Record<string, number>> {
    const days = retentionDays();
    const cutoff = new Date(Date.now() - days * DAY_MS).toISOString();
    const remaining: Record<string, number> = {};
    let removedTotal = 0;

    for (const { collection, field } of PRUNABLE) {
      // DELETE direto do que venceu, sem ler e regravar a coleção inteira (o
      // api_log passa de 100 mil linhas; a regravação travava as gravações).
      removedTotal += await this.store.deleteBefore(collection, field, cutoff);
      remaining[collection] = await this.store.count(collection);
    }

    // Auditoria: retenção própria (padrão 180 dias, PORTAL_AUDIT_RETENTION_DAYS), apagando
    // só o que venceu, sem regravar a coleção (a gravação é append; ver AuditService).
    const auditCutoff = new Date(Date.now() - auditRetentionDays() * DAY_MS).toISOString();
    removedTotal += await this.store.deleteBefore(AUDIT, 'at', auditCutoff);

    // Auditoria por chamada de ferramenta: coleção grande, retenção própria (padrão 90 dias).
    const toolDays = Number(process.env.PORTAL_TOOL_CALLS_RETENTION_DAYS) > 0 ? Number(process.env.PORTAL_TOOL_CALLS_RETENTION_DAYS) : 90;
    removedTotal += await this.store.deleteBefore('tool_calls', 'at', new Date(Date.now() - toolDays * DAY_MS).toISOString());

    if (removedTotal > 0) {
      this.log.log(
        `retenção ${days}d: ${removedTotal} registros removidos (corte ${cutoff}).`,
      );
    }
    return remaining;
  }

  info(): { days: number; cutoff: string; auditDays: number } {
    const days = retentionDays();
    return {
      days,
      cutoff: new Date(Date.now() - days * DAY_MS).toISOString(),
      auditDays: auditRetentionDays(),
    };
  }
}
