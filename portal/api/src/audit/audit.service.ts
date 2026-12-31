import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';

export interface AuditEntry {
  id: string;
  at: string;
  actorUserId: string | null;
  tokenId: string | null;
  clientId: string | null;
  action: string;
  result: 'ok' | 'denied' | 'error';
  detail?: string;
  /** Só nas linhas agregadas (ver AGREGADAS): primeira ocorrência da hora; `at` é a última. */
  firstAt?: string;
}

export const AUDIT = 'audit';

/** Para gravar o evento junto com a mudança que ele registra (`junto` do mutate). */
export function eventoJunto(entry: Omit<AuditEntry, 'id' | 'at'>): { collection: string; doc: AuditEntry } {
  return { collection: AUDIT, doc: { id: randomUUID(), at: new Date().toISOString(), ...entry } };
}

const HOUR_MS = 60 * 60 * 1000;
/** De quanto em quanto tempo o timer confere se a hora virou (descarrega a hora anterior). */
const FLUSH_CHECK_MS = 5 * 60 * 1000;

/**
 * Ações de alta frequência geradas pelo gateway a cada sessão (lista de empresas e
 * resolução de credenciais). Quando dão certo, viram contagem por hora; negadas e com
 * erro continuam linha a linha, porque são as que interessam numa investigação.
 */
const AGREGADAS = new Set(['my-clients', 'resolve']);

/** Dias de retenção da auditoria (PORTAL_AUDIT_RETENTION_DAYS, padrão 180). */
export function auditRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.PORTAL_AUDIT_RETENTION_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : 180;
}

interface Balde {
  row: AuditEntry;
  hora: number;
  n: number;
  ultimoDetalhe?: string;
}

/**
 * Auditoria por (ator, token, cliente, ação, resultado). Sem segredos.
 *
 * - Grava só a linha nova (store.append), sem regravar a coleção. Antes cada log() lia e
 *   regravava as 5000 linhas da coleção, e o teto de 5000 linhas fazia eventos importantes
 *   (auth.login, wa.memoria.*, receita.*, ...) sumirem em poucos dias sob o ruído do gateway.
 * - Retenção por TEMPO (padrão 180 dias, PORTAL_AUDIT_RETENTION_DAYS): a varredura diária do
 *   RetentionService (no boot e a cada 24h) apaga só o que passou da validade (deleteBefore,
 *   sem regravar a coleção).
 *   As linhas antigas continuam no mesmo formato e na mesma coleção: não há migração.
 * - Ruído agregado: 'my-clients' e 'resolve' com result 'ok' viram no máximo 1 linha por
 *   (ação, ator, token, cliente) por hora, com detail 'n=<contagem> último: <detalhe>',
 *   `firstAt` na primeira ocorrência e `at` na última. A contagem fica em memória até a hora
 *   virar (descarregada pela próxima chamada, por um timer ou no desligamento do serviço) e
 *   recent() já mostra a hora em curso. Se o processo morrer sem desligar, perde-se no
 *   máximo a contagem da hora em curso desse ruído; denied/error nunca são agregados.
 */
@Injectable()
export class AuditService implements OnModuleDestroy {
  private readonly baldes = new Map<string, Balde>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly store: StoreService) {}

  async log(entry: Omit<AuditEntry, 'id' | 'at'>): Promise<void> {
    const agora = Date.now();
    if (entry.result === 'ok' && AGREGADAS.has(entry.action)) {
      this.contar(entry, agora);
      await this.flushPending();
      return;
    }
    await this.gravar({ id: randomUUID(), at: new Date(agora).toISOString(), ...entry });
  }

  /**
   * Os N eventos mais recentes, do mais novo ao mais antigo. Lê só os N últimos do banco
   * (query com limite, sem ler a coleção inteira) e junta as contagens da hora em curso.
   * `so`: só os feitos por essas pessoas, nesses clientes ou em nenhum. O limite vale depois do filtro.
   */
  async recent(limit = 100, so?: { atores: string[]; clientes: string[] }): Promise<AuditEntry[]> {
    const gravadas = await this.store.query<AuditEntry>(AUDIT, { limit, ...(so ? { in: { actorUserId: [...so.atores, ''], clientId: [...so.clientes, ''] } } : {}) });
    const pendentes = [...this.baldes.values()]
      .filter(({ row }) => !so || ((!row.actorUserId || so.atores.includes(row.actorUserId)) && (!row.clientId || so.clientes.includes(row.clientId))))
      .map((b) => this.linhaDe(b));
    return [...pendentes, ...gravadas]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit);
  }

  /** Grava as contagens de horas que já terminaram (ou todas, com `tudo`). */
  async flushPending(tudo = false): Promise<void> {
    const horaAtual = Math.floor(Date.now() / HOUR_MS);
    const prontos: Balde[] = [];
    for (const [k, b] of this.baldes) {
      if (tudo || b.hora < horaAtual) {
        this.baldes.delete(k);
        prontos.push(b);
      }
    }
    if (this.baldes.size === 0) this.pararTimer();
    for (const b of prontos) await this.gravar(this.linhaDe(b));
  }

  async onModuleDestroy(): Promise<void> {
    this.pararTimer();
    await this.flushPending(true);
  }

  private contar(entry: Omit<AuditEntry, 'id' | 'at'>, agora: number): void {
    const hora = Math.floor(agora / HOUR_MS);
    const k = [hora, entry.action, entry.actorUserId, entry.tokenId, entry.clientId].join('|');
    const at = new Date(agora).toISOString();
    const b = this.baldes.get(k);
    if (b) {
      b.n++;
      b.row.at = at;
      b.ultimoDetalhe = entry.detail;
    } else {
      const { detail, ...resto } = entry;
      this.baldes.set(k, {
        row: { id: randomUUID(), at, firstAt: at, ...resto },
        hora,
        n: 1,
        ultimoDetalhe: detail,
      });
    }
    if (!this.timer) {
      this.timer = setInterval(() => void this.flushPending(), FLUSH_CHECK_MS);
      this.timer.unref?.();
    }
  }

  private linhaDe(b: Balde): AuditEntry {
    const detail = `n=${b.n}${b.ultimoDetalhe ? ` último: ${b.ultimoDetalhe}` : ''}`.slice(0, 300);
    return { ...b.row, detail };
  }

  private pararTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Para mudança que não pode acontecer sem registro: chame antes dela. Se não gravar, falha. */
  async exigir(entry: Omit<AuditEntry, 'id' | 'at'>): Promise<void> {
    await this.store.append<AuditEntry>(AUDIT, { id: randomUUID(), at: new Date().toISOString(), ...entry });
  }

  private async gravar(row: AuditEntry): Promise<void> {
    await this.store
      .append<AuditEntry>(AUDIT, row)
      .catch(() => undefined); // auditoria nunca derruba a operação
  }
}
