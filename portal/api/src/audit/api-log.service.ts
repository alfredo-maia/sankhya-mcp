import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';

export interface ApiLogEntry {
  id: string;
  at: string; // ISO
  method: string;
  path: string; // sem query string (evita vazar code/token em logs)
  status: number;
  durationMs: number;
  userId: string | null;
  role: string | null;
  ip: string | null;
}

export interface ApiLogQuery {
  limit?: number;
  method?: string;
  status?: number; // exato (ex. 401) ou faixa por centena (4 → 4xx)
  statusClass?: number; // 2,3,4,5
  userId?: string;
  q?: string; // substring em path
}

export const API_LOG = 'api_log';

/**
 * Registro append-only de cada chamada HTTP ao portal-api (segurança/forense).
 * Nunca grava corpo, headers de auth, query string ou segredos — só metadados.
 *
 * Grava só a linha nova (store.append). Antes regravava a coleção inteira a cada
 * requisição (mutate: lê ~24 mil linhas, apaga e reinsere sob lock), o que limitava o
 * portal a poucas requisições por segundo e esgotou o pool do Postgres em 07/12/2026.
 * A poda é por tempo, no RetentionService.
 */
@Injectable()
export class ApiLogService {
  constructor(private readonly store: StoreService) {}

  async log(entry: Omit<ApiLogEntry, 'id' | 'at'>): Promise<void> {
    const row: ApiLogEntry = {
      id: randomUUID(),
      at: new Date().toISOString(),
      ...entry,
    };
    await this.store
      .append<ApiLogEntry>(API_LOG, row)
      .catch(() => undefined); // log nunca derruba a requisição
  }

  async query(q: ApiLogQuery = {}): Promise<ApiLogEntry[]> {
    const limit = Math.min(Math.max(q.limit ?? 200, 1), 1000);
    const rows = await this.store.readAll<ApiLogEntry>(API_LOG);
    const needle = q.q?.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (q.method && r.method !== q.method.toUpperCase()) return false;
      if (q.status && r.status !== q.status) return false;
      if (q.statusClass && Math.floor(r.status / 100) !== q.statusClass)
        return false;
      if (q.userId && r.userId !== q.userId) return false;
      if (needle && !r.path.toLowerCase().includes(needle)) return false;
      return true;
    });
    return filtered
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit);
  }

  async count(): Promise<number> {
    const rows = await this.store.readAll<ApiLogEntry>(API_LOG);
    return rows.length;
  }
}
