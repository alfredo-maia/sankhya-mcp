import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';
import { Access, GrantRecord } from './grant.types';

const GRANTS = 'grants';

@Injectable()
export class GrantsService {
  constructor(private readonly store: StoreService) {}

  /** Cria ou atualiza (upsert) a concessão de um usuário a um cliente. */
  async upsert(
    userId: string,
    clientId: string,
    access: Access,
  ): Promise<GrantRecord> {
    const now = new Date().toISOString();
    return this.store.mutate<GrantRecord, GrantRecord>(GRANTS, (rows) => {
      const idx = rows.findIndex(
        (r) => r.userId === userId && r.clientId === clientId,
      );
      if (idx >= 0) {
        const updated: GrantRecord = { ...rows[idx], access, updatedAt: now };
        const next = [...rows];
        next[idx] = updated;
        return { rows: next, result: updated };
      }
      const rec: GrantRecord = {
        id: randomUUID(),
        userId,
        clientId,
        access,
        createdAt: now,
        updatedAt: now,
      };
      return { rows: [...rows, rec], result: rec };
    });
  }

  async remove(id: string): Promise<void> {
    const removed = await this.store.mutate<GrantRecord, boolean>(
      GRANTS,
      (rows) => {
        const next = rows.filter((r) => r.id !== id);
        return { rows: next, result: next.length !== rows.length };
      },
    );
    if (!removed) throw new NotFoundException('concessão não encontrada');
  }

  /** Todas as concessões (tela de Clientes: uma chamada em vez de uma por cliente). */
  async listAll(): Promise<GrantRecord[]> {
    return this.store.readAll<GrantRecord>(GRANTS);
  }

  async listByUser(userId: string): Promise<GrantRecord[]> {
    const rows = await this.store.readAll<GrantRecord>(GRANTS);
    return rows.filter((r) => r.userId === userId);
  }

  async listByClient(clientId: string): Promise<GrantRecord[]> {
    const rows = await this.store.readAll<GrantRecord>(GRANTS);
    return rows.filter((r) => r.clientId === clientId);
  }

  /** Acesso efetivo do usuário a um cliente, ou null se não houver concessão. */
  async accessOf(userId: string, clientId: string): Promise<Access | null> {
    const rows = await this.store.readAll<GrantRecord>(GRANTS);
    const g = rows.find((r) => r.userId === userId && r.clientId === clientId);
    return g ? g.access : null;
  }

  /** Remove todas as concessões que referenciam um cliente (ao excluí-lo). */
  async removeByClient(clientId: string): Promise<void> {
    await this.store.mutate<GrantRecord, true>(GRANTS, (rows) => ({
      rows: rows.filter((r) => r.clientId !== clientId),
      result: true,
    }));
  }

  /** Remove todas as concessões de um usuário (ao excluí-lo). */
  async removeByUser(userId: string): Promise<void> {
    await this.store.mutate<GrantRecord, true>(GRANTS, (rows) => ({
      rows: rows.filter((r) => r.userId !== userId),
      result: true,
    }));
  }
}
