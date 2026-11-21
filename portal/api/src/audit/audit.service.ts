import { Injectable } from '@nestjs/common';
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
}

const AUDIT = 'audit';
const MAX_ROWS = 5000; // retenção simples no store de arquivo

/** Log append-only por (ator, token, cliente, ação, resultado). Sem segredos. */
@Injectable()
export class AuditService {
  constructor(private readonly store: StoreService) {}

  async log(entry: Omit<AuditEntry, 'id' | 'at'>): Promise<void> {
    const row: AuditEntry = {
      id: randomUUID(),
      at: new Date().toISOString(),
      ...entry,
    };
    await this.store
      .mutate<AuditEntry, true>(AUDIT, (rows) => {
        const next = [...rows, row];
        return {
          rows: next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next,
          result: true,
        };
      })
      .catch(() => undefined); // auditoria nunca derruba a operação
  }

  async recent(limit = 100): Promise<AuditEntry[]> {
    const rows = await this.store.readAll<AuditEntry>(AUDIT);
    return rows.slice(-limit).reverse();
  }
}
