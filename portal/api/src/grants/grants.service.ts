import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { ClientRecord } from '../clients/client.types';
import { StoreService } from '../store/store.service';
import type { UserRecord } from '../users/user.types';
import { Access, GrantRecord, PermissaoDados, PermissaoDadosRecord } from './grant.types';

const GRANTS = 'grants';
const PERMISSOES = 'permissoes_dados';

/**
 * As consultas daqui dão o acesso que vale agora (docs/specs/215-perfil-master.md): Cliente
 * Especial é só do Master (`admin`), e o Administrador (`gerente`) tem escrita em todos os outros. As `gravadas` são as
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

  /** Cria ou atualiza (upsert) a concessão de um usuário a um cliente. */
  async upsert(
    userId: string,
    clientId: string,
    access: Access,
    grantedBy: string | null = null,
  ): Promise<GrantRecord> {
    const now = new Date().toISOString();
    return this.store.mutate<GrantRecord, GrantRecord>(GRANTS, (rows) => {
      const idx = rows.findIndex(
        (r) => r.userId === userId && r.clientId === clientId,
      );
      if (idx >= 0) {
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

  async remove(id: string): Promise<void> {
    const removed = await this.store.mutate<GrantRecord, GrantRecord | undefined>(GRANTS, (rows) => ({
      rows: rows.filter((r) => r.id !== id),
      result: rows.find((r) => r.id === id),
    }));
    if (!removed) throw new NotFoundException('concessão não encontrada');
    // limpeza: mesmo se parar aqui, a permissão antiga não vale em outra concessão (concessaoId)
    await this.apagarPermissoes((p) => p.userId === removed.userId && p.clientId === removed.clientId);
  }

  /**
   * Permissão de dados da pessoa no cliente. Fica fora da concessão porque Master e Administrador
   * acessam sem ter uma gravada. Não dá acesso ao cliente nem a tela negada no Sankhya.
   */
  async permissaoDados(userId: string, clientId: string): Promise<PermissaoDados> {
    const p = (await this.permissoesDaPessoa(userId)).find((r) => r.clientId === clientId);
    return { dadosPessoais: p?.dadosPessoais === true, folha: p?.folha === true };
  }

  /** Só as que valem: a dada em uma concessão já retirada não volta com a concessão nova. */
  async permissoesDaPessoa(userId: string): Promise<PermissaoDadosRecord[]> {
    const permissoes = (await this.store.readAll<PermissaoDadosRecord>(PERMISSOES)).filter((r) => r.userId === userId);
    if (permissoes.length === 0) return [];
    const concessao = await this.concessoesDe(userId);
    return permissoes.filter((p) => p.concessaoId === (concessao.get(p.clientId) ?? null));
  }

  private async concessoesDe(userId: string): Promise<Map<string, string>> {
    return new Map((await this.gravadas()).filter((g) => g.userId === userId).map((g) => [g.clientId, g.id]));
  }

  async gravarPermissaoDados(userId: string, clientId: string, nova: PermissaoDados, porUserId: string): Promise<PermissaoDadosRecord> {
    const concessaoId = (await this.concessoesDe(userId)).get(clientId) ?? null;
    const rec: PermissaoDadosRecord = { userId, clientId, concessaoId, dadosPessoais: nova.dadosPessoais, folha: nova.folha, porUserId, updatedAt: new Date().toISOString() };
    return this.store.mutate<PermissaoDadosRecord, PermissaoDadosRecord>(PERMISSOES, (rows) => ({
      rows: [...rows.filter((r) => r.userId !== userId || r.clientId !== clientId), rec],
      result: rec,
    }));
  }

  private async apagarPermissoes(quais: (p: PermissaoDadosRecord) => boolean): Promise<void> {
    await this.store.mutate<PermissaoDadosRecord, true>(PERMISSOES, (rows) => ({ rows: rows.filter((r) => !quais(r)), result: true }));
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
    await this.apagarPermissoes((p) => p.clientId === clientId);
  }

  /** Remove todas as concessões de um usuário (ao excluí-lo). */
  async removeByUser(userId: string): Promise<void> {
    await this.store.mutate<GrantRecord, true>(GRANTS, (rows) => ({
      rows: rows.filter((r) => r.userId !== userId),
      result: true,
    }));
    await this.apagarPermissoes((p) => p.userId === userId);
  }
}
