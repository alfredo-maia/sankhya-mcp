import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuditEntry } from '../audit/audit.service';
import { AuthUser } from '../auth/jwt.types';
import { ClientRecord } from '../clients/client.types';
import { Access, GrantRecord } from '../grants/grant.types';
import { GrantsService } from '../grants/grants.service';
import { StoreService } from '../store/store.service';
import { UserRecord } from '../users/user.types';
import { VpnNetworkRecord } from '../vpn/vpn.types';

export interface ClienteAlcancado {
  access: Access;
  /** Cadastrado por ele (excluir os demais é do administrador). */
  proprio: boolean;
}

export interface RedeAlcancada {
  /** Também atende cliente fora do alcance dele: desconectar pararia o trabalho de outra empresa. */
  compartilhada: boolean;
  /** Cadastrada por ele. */
  propria: boolean;
}

/** O que o gerente pode em cada pessoa: a tela não oferece o que o servidor recusaria. */
export interface PodeNaPessoa {
  /** Senha, 2FA, telefone do WhatsApp e exclusão. */
  entrar: boolean;
  reativar: boolean;
}

/** Perfis que o gerente cria e administra. */
const EQUIPE = ['operador', 'leitor'];

/**
 * O que cada pessoa administra (docs/specs/213-cliente-especial.md). Administrador: tudo. Gerente: todos
 * os clientes, menos os especiais, mais direitos nos que cadastrou, e as pessoas que criou. O que está
 * fora responde como inexistente, para não revelar que existe.
 */
@Injectable()
export class AlcanceService {
  constructor(
    private readonly store: StoreService,
    private readonly grants: GrantsService,
  ) {}

  /** Clientes do alcance; null = todos (administrador). */
  async clientes(ator: AuthUser): Promise<Map<string, ClienteAlcancado> | null> {
    if (ator.role === 'admin') return null;
    if (ator.role !== 'gerente') return new Map();
    const [grants, clients] = await Promise.all([
      this.grants.listByUser(ator.sub),
      this.store.readAll<ClientRecord>('clients'),
    ]);
    const dono = new Map(clients.map((c) => [c.id, c.createdBy ?? null]));
    return new Map(
      grants
        .filter((g) => dono.has(g.clientId))
        .map((g) => [g.clientId, { access: g.access, proprio: dono.get(g.clientId) === ator.sub }]),
    );
  }

  /** ver: qualquer acesso; editar: acesso de escrita; dono: cadastrado por ele, com escrita. */
  async exigirCliente(ator: AuthUser, clientId: string, nivel: 'ver' | 'editar' | 'dono'): Promise<void> {
    const meus = await this.clientes(ator);
    if (!meus) return;
    const c = meus.get(clientId);
    if (!c) throw new NotFoundException('cliente não encontrado');
    if (nivel !== 'ver' && c.access !== 'write') throw new ForbiddenException('seu acesso a este cliente é só de leitura');
    if (nivel === 'dono' && !c.proprio) throw new ForbiddenException('só o administrador faz isso neste cliente');
  }

  /** Pessoas que ele administra; null = todas (administrador). */
  async pessoas(ator: AuthUser): Promise<Set<string> | null> {
    if (ator.role === 'admin') return null;
    if (ator.role !== 'gerente') return new Set();
    const rows = await this.store.readAll<UserRecord>('users');
    return new Set(rows.filter((u) => u.createdBy === ator.sub && EQUIPE.includes(u.role)).map((u) => u.id));
  }

  /** Quem tem algum acesso maior que o dele. */
  private async alcancamMais(ator: AuthUser): Promise<Set<string>> {
    const [meus, grants] = await Promise.all([this.clientes(ator), this.grants.gravadas()]);
    if (!meus) return new Set();
    return new Set(
      grants
        .filter((g) => {
          const c = meus.get(g.clientId);
          return !c || (g.access === 'write' && c.access !== 'write');
        })
        .map((g) => g.userId),
    );
  }

  /** O que ele pode em cada pessoa que administra; null = tudo (administrador). */
  async permissoes(ator: AuthUser): Promise<Map<string, PodeNaPessoa> | null> {
    const minhas = await this.pessoas(ator);
    if (!minhas) return null;
    const [alem, rows] = await Promise.all([this.alcancamMais(ator), this.store.readAll<UserRecord>('users')]);
    return new Map(
      rows
        .filter((u) => minhas.has(u.id))
        .map((u) => [u.id, { entrar: !alem.has(u.id), reativar: u.active || u.deactivatedBy === ator.sub }]),
    );
  }

  /**
   * `entrar`: a mudança permitiria entrar como a pessoa (senha, 2FA, telefone do WhatsApp) ou apagá-la.
   * Recusada se ela alcança mais do que ele: o acesso dela viraria o dele.
   */
  async exigirPessoa(ator: AuthUser, userId: string, opts: { entrar?: boolean } = {}): Promise<void> {
    const minhas = await this.pessoas(ator);
    if (!minhas) return;
    if (!minhas.has(userId)) throw new NotFoundException('usuário não encontrado');
    if (!opts.entrar) return;
    if ((await this.alcancamMais(ator)).has(userId)) throw new ForbiddenException('esta pessoa tem acessos dados pelo administrador; peça a ele esta mudança');
  }

  /** Concessões visíveis: de clientes do alcance e de pessoas que ele administra. */
  async filtrarConcessoes(ator: AuthUser, rows: GrantRecord[]): Promise<GrantRecord[]> {
    const [meus, minhas] = await Promise.all([this.clientes(ator), this.pessoas(ator)]);
    if (!meus || !minhas) return rows;
    return rows.filter((g) => meus.has(g.clientId) && minhas.has(g.userId));
  }

  /** VPNs do alcance: as que criou e as dos clientes do alcance; null = todas (administrador). */
  async redes(ator: AuthUser): Promise<Map<string, RedeAlcancada> | null> {
    const meus = await this.clientes(ator);
    if (!meus) return null;
    const [redes, clients] = await Promise.all([
      this.store.readAll<VpnNetworkRecord>('vpn_networks'),
      this.store.readAll<ClientRecord>('clients'),
    ]);
    const alcance = new Map<string, RedeAlcancada>();
    for (const r of redes) {
      const usam = clients.filter((c) => c.vpnNetworkId === r.id);
      if (r.createdBy === ator.sub || usam.some((c) => meus.has(c.id))) {
        alcance.set(r.id, { compartilhada: usam.some((c) => !meus.has(c.id)), propria: r.createdBy === ator.sub });
      }
    }
    return alcance;
  }

  /** Mudar ou excluir: só a que cadastrou, e só enquanto nenhuma empresa de fora depende dela. */
  async exigirVpnPropria(ator: AuthUser, vpnId: string): Promise<void> {
    const rede = await this.exigirVpn(ator, vpnId);
    if (rede && (!rede.propria || rede.compartilhada)) throw new ForbiddenException('só o administrador muda esta VPN');
  }

  async exigirVpn(ator: AuthUser, vpnId: string): Promise<RedeAlcancada | null> {
    const redes = await this.redes(ator);
    if (!redes) return null;
    const rede = redes.get(vpnId);
    if (!rede) throw new NotFoundException('rede VPN não encontrada');
    return rede;
  }

  /**
   * Eventos de auditoria visíveis: feitos por ele ou por quem ele criou, em cliente do alcance ou em
   * nenhum. Sem cliente, o texto livre do evento dos outros sai: pode citar empresa de fora.
   */
  async filtrarEventos(ator: AuthUser, rows: AuditEntry[]): Promise<AuditEntry[]> {
    const [meus, minhas] = await Promise.all([this.clientes(ator), this.pessoas(ator)]);
    if (!meus || !minhas) return rows;
    return rows
      .filter((e) => !!e.actorUserId && (e.actorUserId === ator.sub || minhas.has(e.actorUserId)) && (!e.clientId || meus.has(e.clientId)))
      .map(({ detail, ...e }) => (e.clientId || e.actorUserId === ator.sub ? { ...e, detail } : e));
  }
}
