import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuditEntry } from '../audit/audit.service';
import { AuthUser } from '../auth/jwt.types';
import { ClientRecord } from '../clients/client.types';
import { Access, GrantRecord } from '../grants/grant.types';
import { GrantsService } from '../grants/grants.service';
import { StoreService } from '../store/store.service';
import type { AgentTokenRecord } from '../tokens/token.types';
import { UserRecord } from '../users/user.types';
import { VpnNetworkRecord } from '../vpn/vpn.types';

export interface ClienteAlcancado {
  access: Access;
}

export interface RedeAlcancada {
  /** Também atende cliente fora do alcance dele: desconectar pararia o trabalho de outra empresa. */
  compartilhada: boolean;
  /** Cadastrada por ele. */
  propria: boolean;
}

/**
 * O que cada pessoa administra (docs/specs/215-perfil-master.md). Na tela, `admin` é o Master e
 * `gerente` é o Administrador. Master: tudo. Administrador: tudo, menos o que é de
 * Cliente Especial e os próprios Masters, que respondem como inexistentes para não revelar que existem.
 */
@Injectable()
export class AlcanceService {
  constructor(
    private readonly store: StoreService,
    private readonly grants: GrantsService,
  ) {}

  /** Clientes do alcance; null = todos (Master). */
  async clientes(ator: AuthUser): Promise<Map<string, ClienteAlcancado> | null> {
    if (ator.role === 'admin') return null;
    if (ator.role !== 'gerente') return new Map();
    const [grants, clients] = await Promise.all([
      this.grants.listByUser(ator.sub),
      this.store.readAll<ClientRecord>('clients'),
    ]);
    const existe = new Set(clients.map((c) => c.id));
    return new Map(grants.filter((g) => existe.has(g.clientId)).map((g) => [g.clientId, { access: g.access }]));
  }

  async exigirCliente(ator: AuthUser, clientId: string): Promise<void> {
    const meus = await this.clientes(ator);
    if (meus && !meus.has(clientId)) throw new NotFoundException('cliente não encontrado');
  }

  /** Pessoas que ele administra; null = todas (Master). */
  async pessoas(ator: AuthUser): Promise<Set<string> | null> {
    if (ator.role === 'admin') return null;
    if (ator.role !== 'gerente') return new Set();
    return new Set((await this.store.readAll<UserRecord>('users')).filter((u) => u.role !== 'admin').map((u) => u.id));
  }

  async exigirPessoa(ator: AuthUser, userId: string): Promise<void> {
    const pessoas = await this.pessoas(ator);
    if (pessoas && !pessoas.has(userId)) throw new NotFoundException('usuário não encontrado');
  }

  /** Concessões visíveis: de clientes e pessoas do alcance. */
  async filtrarConcessoes(ator: AuthUser, rows: GrantRecord[]): Promise<GrantRecord[]> {
    const [meus, pessoas] = await Promise.all([this.clientes(ator), this.pessoas(ator)]);
    if (!meus || !pessoas) return rows;
    return rows
      .filter((g) => meus.has(g.clientId) && pessoas.has(g.userId))
      .map((g) => (g.grantedBy && !pessoas.has(g.grantedBy) ? { ...g, grantedBy: null } : g));
  }

  /**
   * VPNs do alcance; null = todas (Master). Fora: a usada só por Cliente Especial,
   * mesmo que ele a tenha cadastrado, e a que um Master
   * cadastrou e ainda não ligou a cliente nenhum, que pode ser de um especial a caminho.
   */
  async redes(ator: AuthUser): Promise<Map<string, RedeAlcancada> | null> {
    const meus = await this.clientes(ator);
    if (!meus) return null;
    const [redes, clients, users] = await Promise.all([
      this.store.readAll<VpnNetworkRecord>('vpn_networks'),
      this.store.readAll<ClientRecord>('clients'),
      this.store.readAll<UserRecord>('users'),
    ]);
    const administradores = new Set(users.filter((u) => u.role === 'gerente').map((u) => u.id));
    const alcance = new Map<string, RedeAlcancada>();
    for (const r of redes) {
      const usam = clients.filter((c) => c.vpnNetworkId === r.id);
      const semCliente = usam.length === 0 && !!r.createdBy && administradores.has(r.createdBy);
      if (semCliente || usam.some((c) => meus.has(c.id))) {
        alcance.set(r.id, { compartilhada: usam.some((c) => !meus.has(c.id)), propria: r.createdBy === ator.sub });
      }
    }
    return alcance;
  }

  /** Mudar ou excluir: só enquanto nenhum cliente de fora do alcance depende dela. */
  async exigirVpnEditavel(ator: AuthUser, vpnId: string): Promise<void> {
    if ((await this.exigirVpn(ator, vpnId))?.compartilhada) throw new ForbiddenException('esta VPN não pode ser alterada agora');
  }

  async exigirVpn(ator: AuthUser, vpnId: string): Promise<RedeAlcancada | null> {
    const redes = await this.redes(ator);
    if (!redes) return null;
    const rede = redes.get(vpnId);
    if (!rede) throw new NotFoundException('rede VPN não encontrada');
    return rede;
  }

  /** Tira de uma lista guardada antes os Clientes Especiais e os já excluídos; o Master vê a lista inteira. */
  async semEspecial(ator: Pick<AuthUser, 'role'>, ids: string[]): Promise<string[]> {
    if (ator.role === 'admin') return ids;
    const visiveis = new Set((await this.store.readAll<ClientRecord>('clients')).filter((c) => !c.especial).map((c) => c.id));
    return ids.filter((id) => visiveis.has(id));
  }

  /**
   * Como qualquer pessoa vê um token, dela ou da equipe: o nome é texto livre (o do WhatsApp traz o da empresa),
   * então vira genérico se cita Cliente Especial ou se o token está preso a um, a um cliente excluído ou, no do
   * WhatsApp, a um que ela não acessa. O código do especial e o do excluído saem da lista de clientes.
   */
  async rotuloDeToken(ator: AuthUser): Promise<<T extends Pick<AgentTokenRecord, 'name' | 'clientIds' | 'purpose'>>(t: T) => T> {
    if (ator.role === 'admin') return (t) => t;
    const [grants, clients] = await Promise.all([this.grants.listByUser(ator.sub), this.store.readAll<ClientRecord>('clients')]);
    const meus = new Set(grants.map((g) => g.clientId));
    const visiveis = new Set(clients.filter((c) => !c.especial).map((c) => c.id));
    const segredos = clients.filter((c) => c.especial).flatMap((c) => [c.id, c.name.toLowerCase()]);
    return (t) => {
      const clientIds = t.clientIds?.filter((id) => visiveis.has(id)) ?? null;
      const preso = (t.clientIds ?? []).some((id) => !visiveis.has(id) || (t.purpose === 'whatsapp' && !meus.has(id)));
      const oculto = preso || segredos.some((s) => t.name.toLowerCase().includes(s));
      return { ...t, clientIds, name: oculto ? (t.purpose === 'whatsapp' ? 'WhatsApp' : 'token') : t.name };
    };
  }

  /** Diz se um texto livre cita Master, cliente ou VPN de fora do alcance; null = a pessoa vê tudo. */
  async citaDeFora(ator: AuthUser): Promise<((texto: string | null | undefined) => boolean) | null> {
    const [meus, pessoas, minhasRedes] = await Promise.all([this.clientes(ator), this.pessoas(ator), this.redes(ator)]);
    if (!meus || !pessoas || !minhasRedes) return null;
    const [clients, redes, users] = await Promise.all([
      this.store.readAll<ClientRecord>('clients'),
      this.store.readAll<VpnNetworkRecord>('vpn_networks'),
      this.store.readAll<UserRecord>('users'),
    ]);
    const segredos = [
      ...clients.filter((c) => !meus.has(c.id)).flatMap((c) => [c.id, c.name]),
      ...redes.filter((r) => !minhasRedes.has(r.id)).flatMap((r) => [r.id, r.label, r.gateway]),
      ...users.filter((u) => !pessoas.has(u.id)).flatMap((u) => [u.id, u.username]),
    ].filter(Boolean).map((t) => t.toLowerCase());
    return (texto) => !!texto && segredos.some((t) => texto.toLowerCase().includes(t));
  }

  /**
   * Eventos de auditoria visíveis: de pessoas do alcance (ou sem pessoa), em cliente do alcance ou em
   * nenhum. O texto livre sai se cita algo de fora, ou se não há pessoa nem cliente.
   */
  async filtrarEventos(ator: AuthUser, rows: AuditEntry[]): Promise<AuditEntry[]> {
    const [meus, pessoas, cita] = await Promise.all([this.clientes(ator), this.pessoas(ator), this.citaDeFora(ator)]);
    if (!meus || !pessoas || !cita) return rows;
    return rows
      .filter((e) => (!e.actorUserId || pessoas.has(e.actorUserId)) && (!e.clientId || meus.has(e.clientId)))
      .map(({ detail, ...e }) => ((e.clientId || e.actorUserId) && !cita(detail) ? { ...e, detail } : e));
  }
}
