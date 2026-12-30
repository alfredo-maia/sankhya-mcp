import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { ClientRecord } from '../clients/client.types';
import { StoreService } from '../store/store.service';
import type { UserRecord } from '../users/user.types';
import { Access, GrantRecord } from './grant.types';

const GRANTS = 'grants';
const DO_ADMIN = 'este acesso foi dado pelo administrador; só ele pode mudar';

/**
 * As consultas daqui dão o acesso que vale agora (docs/specs/213-cliente-especial.md): cliente
 * especial é só do administrador, e o gerente tem escrita em todos os outros. As `gravadas` são as
 * concessões como estão no banco, para a tela que as administra.
 */
@Injectable()
export class GrantsService {
  constructor(private readonly store: StoreService) {}

  private async efetivas(): Promise<GrantRecord[]> {
    const [rows, clients, users] = await Promise.all([
      this.store.readAll<GrantRecord>(GRANTS),
      this.store.readAll<ClientRecord>('clients'),
      this.store.readAll<UserRecord>('users'),
    ]);
    const especiais = new Set(clients.filter((c) => c.especial).map((c) => c.id));
    const papel = new Map(users.map((u) => [u.id, u.role]));
    const dosDemais = rows.filter((g) => papel.get(g.userId) === 'admin' || (papel.get(g.userId) !== 'gerente' && !especiais.has(g.clientId)));
    const doGerente = users.filter((u) => u.role === 'gerente').flatMap((u) =>
      clients.filter((c) => !c.especial).map((c): GrantRecord => ({
        id: `gerente:${u.id}:${c.id}`, userId: u.id, clientId: c.id, access: 'write', grantedBy: null, createdAt: c.createdAt, updatedAt: c.updatedAt,
      })),
    );
    return [...dosDemais, ...doGerente];
  }

  async gravadas(): Promise<GrantRecord[]> {
    return this.store.readAll<GrantRecord>(GRANTS);
  }

  /**
   * Cria ou atualiza (upsert) a concessão de um usuário a um cliente. `soSua`: recusa mudar a que
   * outra pessoa concedeu (o gerente não mexe na do administrador).
   */
  async upsert(
    userId: string,
    clientId: string,
    access: Access,
    grantedBy: string | null = null,
    soSua = false,
  ): Promise<GrantRecord> {
    const now = new Date().toISOString();
    return this.store.mutate<GrantRecord, GrantRecord>(GRANTS, (rows) => {
      const idx = rows.findIndex(
        (r) => r.userId === userId && r.clientId === clientId,
      );
      if (idx >= 0) {
        if (soSua && rows[idx].grantedBy !== grantedBy) throw new ForbiddenException(DO_ADMIN);
        const updated: GrantRecord = { ...rows[idx], access, grantedBy, updatedAt: now };
        const next = [...rows];
        next[idx] = updated;
        return { rows: next, result: updated };
      }
      const rec: GrantRecord = {
        id: randomUUID(),
        userId,
        clientId,
        access,
        grantedBy,
        createdAt: now,
        updatedAt: now,
      };
      return { rows: [...rows, rec], result: rec };
    });
  }

  async findById(id: string): Promise<GrantRecord | undefined> {
    return (await this.store.readAll<GrantRecord>(GRANTS)).find((r) => r.id === id);
  }

  /** `soDe`: só remove se foi essa pessoa quem concedeu. */
  async remove(id: string, soDe?: string): Promise<void> {
    const removed = await this.store.mutate<GrantRecord, boolean>(
      GRANTS,
      (rows) => {
        if (soDe && rows.some((r) => r.id === id && r.grantedBy !== soDe)) throw new ForbiddenException(DO_ADMIN);
        const next = rows.filter((r) => r.id !== id);
        return { rows: next, result: next.length !== rows.length };
      },
    );
    if (!removed) throw new NotFoundException('concessão não encontrada');
  }

  async listAll(): Promise<GrantRecord[]> {
    return this.efetivas();
  }

  async listByUser(userId: string): Promise<GrantRecord[]> {
    return (await this.efetivas()).filter((r) => r.userId === userId);
  }

  /** Acesso efetivo do usuário a um cliente, ou null se não houver. */
  async accessOf(userId: string, clientId: string): Promise<Access | null> {
    const g = (await this.efetivas()).find((r) => r.userId === userId && r.clientId === clientId);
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
