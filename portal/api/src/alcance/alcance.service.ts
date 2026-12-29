import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../auth/jwt.types';
import { ClientRecord } from '../clients/client.types';
import { Access, GrantRecord } from '../grants/grant.types';
import { GrantsService } from '../grants/grants.service';
import { StoreService } from '../store/store.service';
import { UserRecord } from '../users/user.types';
import { VpnNetworkRecord } from '../vpn/vpn.types';

export interface ClienteAlcancado {
  access: Access;
  /** Cadastrado por ele (os demais foram liberados pelo administrador). */
  proprio: boolean;
}

/** Perfis que o gerente cria e administra. */
const EQUIPE = ['operador', 'leitor'];

/**
 * O que cada pessoa administra (docs/specs/206-perfil-gerente.md). Administrador: tudo. Gerente: os
 * clientes com concessão dele, mais direitos nos que cadastrou, e as pessoas que criou. O que está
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

  /**
   * `entrar`: a mudança permitiria entrar como a pessoa (senha, 2FA, telefone do WhatsApp) ou apagá-la.
   * Recusada se ela alcança mais do que ele: o acesso dela viraria o dele.
   */
  async exigirPessoa(ator: AuthUser, userId: string, opts: { entrar?: boolean } = {}): Promise<void> {
    const minhas = await this.pessoas(ator);
    if (!minhas) return;
    if (!minhas.has(userId)) throw new NotFoundException('usuário não encontrado');
    if (!opts.entrar) return;
    const meus = (await this.clientes(ator))!;
    const alem = (await this.grants.listByUser(userId)).some((g) => {
      const c = meus.get(g.clientId);
      return !c || (g.access === 'write' && c.access !== 'write');
    });
    if (alem) throw new ForbiddenException('esta pessoa tem acessos dados pelo administrador; peça a ele esta mudança');
  }

  /** Concessões visíveis: de clientes do alcance e de pessoas que ele administra. */
  async filtrarConcessoes(ator: AuthUser, rows: GrantRecord[]): Promise<GrantRecord[]> {
    const [meus, minhas] = await Promise.all([this.clientes(ator), this.pessoas(ator)]);
    if (!meus || !minhas) return rows;
    return rows.filter((g) => meus.has(g.clientId) && minhas.has(g.userId));
  }

  /** VPN que ele pode ligar a um cliente: a que criou ou a de um cliente do alcance. */
  async exigirVpn(ator: AuthUser, vpnId: string): Promise<void> {
    const meus = await this.clientes(ator);
    if (!meus) return;
    const [redes, clients] = await Promise.all([
      this.store.readAll<VpnNetworkRecord>('vpn_networks'),
      this.store.readAll<ClientRecord>('clients'),
    ]);
    const existe = redes.find((r) => r.id === vpnId);
    const alcanca = existe && (existe.createdBy === ator.sub || clients.some((c) => c.vpnNetworkId === vpnId && meus.has(c.id)));
    if (!alcanca) throw new NotFoundException('rede VPN não encontrada');
  }
}
