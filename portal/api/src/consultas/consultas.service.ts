import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { GrantsService } from '../grants/grants.service';
import { ClientsService } from '../clients/clients.service';
import { AuditService } from '../audit/audit.service';
import { ToolCallRecord, ToolCallsService } from '../audit/tool-calls.service';
import { ResumoDados, somarPorEmpresa } from '../audit/dados-pessoais';
import type { Cargo, UserRecord } from '../users/user.types';

/** Pessoa que o pedinte pode acompanhar na aba Consultas. */
export interface TeamMember {
  id: string;
  username: string;
  name: string;
  cargo: Cargo | null;
  reportsTo: string | null;
  self: boolean;
  active: boolean;
}

export interface ConsultaRow {
  id: string;
  at: string;
  userId: string;
  userName: string;
  channel: ToolCallRecord['channel'];
  clientId: string | null;
  clientName: string | null;
  clientEnvironment: string | null;
  tool: string;
  outcome: ToolCallRecord['outcome'];
  detail: string | null;
  rows: number | null;
  /** Modo API Gateway: CODUSU de integração que executou a chamada. */
  integracaoCodUsu: number | null;
  ms: number | null;
  /** O que foi pedido (argumentos da ferramenta). */
  args: unknown;
}

export interface ConsultasFilter {
  usuario?: string;
  empresa?: string;
  canal?: string;
  de?: string;
  ate?: string;
  limit?: number;
}

/**
 * Alcance de quem pede:
 * - admin do portal: todos os usuários e empresas;
 * - demais: ele mesmo + todos abaixo dele na cadeia "responde a", que tenham acesso a
 *   pelo menos uma empresa em comum com ele; das outras pessoas só aparecem as consultas
 *   feitas nas empresas a que o pedinte tem acesso (as próprias aparecem todas).
 */
interface Scope {
  requester: UserRecord;
  isAdmin: boolean;
  /** Empresas do pedinte (null = admin, todas). */
  clientIds: Set<string> | null;
  members: Map<string, UserRecord>;
}

/** O banco devolve até 1.000 por consulta; um fica de sobra para saber se há mais. */
const MAX_RESUMO = 999;

const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;

@Injectable()
export class ConsultasService {
  constructor(
    private readonly users: UsersService,
    private readonly grants: GrantsService,
    private readonly clients: ClientsService,
    private readonly toolCalls: ToolCallsService,
    private readonly audit: AuditService,
  ) {}

  private async scope(requesterId: string): Promise<Scope> {
    const requester = await this.users.findById(requesterId);
    if (!requester || !requester.active) throw new UnauthorizedException('usuário inexistente ou inativo');
    const all = (await Promise.all((await this.users.list()).map((u) => this.users.findById(u.id)))).filter(
      (u): u is UserRecord => !!u,
    );
    if (requester.role === 'admin') {
      return { requester, isAdmin: true, clientIds: null, members: new Map(all.map((u) => [u.id, u])) };
    }
    const grants = await this.grants.listAll();
    const companiesOf = new Map<string, Set<string>>();
    for (const g of grants) {
      if (!companiesOf.has(g.userId)) companiesOf.set(g.userId, new Set());
      companiesOf.get(g.userId)!.add(g.clientId);
    }
    const mine = companiesOf.get(requester.id) ?? new Set<string>();
    // o Administrador vê a equipe toda, nas empresas do alcance dele
    if (requester.role === 'gerente') return { requester, isAdmin: false, clientIds: mine, members: new Map(all.filter((u) => u.role !== 'admin').map((u) => [u.id, u])) };
    const children = new Map<string, UserRecord[]>();
    for (const u of all) {
      if (!u.reportsTo) continue;
      if (!children.has(u.reportsTo)) children.set(u.reportsTo, []);
      children.get(u.reportsTo)!.push(u);
    }
    const members = new Map<string, UserRecord>([[requester.id, requester]]);
    const seen = new Set<string>([requester.id]);
    const queue = [requester.id];
    while (queue.length) {
      for (const child of children.get(queue.shift()!) ?? []) {
        if (seen.has(child.id)) continue; // ciclo antigo no cadastro não trava a busca
        seen.add(child.id);
        queue.push(child.id);
        const shares = [...(companiesOf.get(child.id) ?? [])].some((c) => mine.has(c));
        if (shares) members.set(child.id, child);
      }
    }
    return { requester, isAdmin: false, clientIds: mine, members };
  }

  /** Equipe visível e empresas para os filtros da tela. */
  async team(requesterId: string): Promise<{ members: TeamMember[]; empresas: { id: string; name: string; environment: string }[]; admin: boolean }> {
    const sc = await this.scope(requesterId);
    const clients = await this.clients.list();
    const members = [...sc.members.values()].map<TeamMember>((u) => ({
      id: u.id,
      username: u.username,
      name: u.name || u.username,
      cargo: u.cargo ?? null,
      reportsTo: u.reportsTo && sc.members.has(u.reportsTo) ? u.reportsTo : null,
      self: u.id === sc.requester.id,
      active: u.active,
    }));
    members.sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name));
    const empresas = clients
      .filter((c) => !sc.clientIds || sc.clientIds.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, environment: c.environment }));
    return { members, empresas, admin: sc.isAdmin };
  }

  /** Busca dentro do alcance de quem pede; traz um registro além do limite para saber se há mais. */
  private async buscar(sc: Scope, f: ConsultasFilter, limit: number): Promise<ToolCallRecord[]> {
    for (const d of [f.de, f.ate]) if (d && !ISO.test(d)) throw new BadRequestException('data inválida (use AAAA-MM-DD)');
    if (f.canal && f.canal !== 'mcp' && f.canal !== 'whatsapp') throw new BadRequestException('canal inválido');
    // fora do alcance = "não existe" (não revela se a pessoa ou a empresa existem)
    if (f.usuario && !sc.members.has(f.usuario)) throw new NotFoundException('usuário não encontrado');
    if (f.empresa && sc.clientIds && !sc.clientIds.has(f.empresa)) throw new NotFoundException('empresa não encontrada');
    const to = f.ate ? (f.ate.length === 10 ? `${f.ate}T23:59:59.999Z` : f.ate) : undefined;
    const from = f.de ? (f.de.length === 10 ? `${f.de}T00:00:00.000Z` : f.de) : undefined;
    const userIds = f.usuario ? [f.usuario] : [...sc.members.keys()];

    const ask = (users: string[], clientIds?: string[]) =>
      users.length === 0 || (clientIds && clientIds.length === 0)
        ? Promise.resolve([] as ToolCallRecord[])
        : this.toolCalls.query({ userIds: users, clientIds, channels: f.canal ? [f.canal] : undefined, from, to, limit: limit + 1 });

    let found: ToolCallRecord[];
    if (sc.isAdmin) {
      found = await ask(userIds, f.empresa ? [f.empresa] : undefined);
    } else {
      const own = userIds.filter((id) => id === sc.requester.id);
      const others = userIds.filter((id) => id !== sc.requester.id);
      const allowed = f.empresa ? [f.empresa] : [...sc.clientIds!];
      const [a, b] = await Promise.all([ask(own, f.empresa ? [f.empresa] : undefined), ask(others, allowed)]);
      found = [...a, ...b].sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
    }
    // o que a pessoa consultou antes num cliente hoje especial também some
    const especiais = sc.isAdmin ? new Set<string>() : new Set((await this.clients.list()).filter((c) => c.especial).map((c) => c.id));
    // defesa extra: nada fora do alcance passa, mesmo que a consulta ao banco erre
    return found.filter(
      (r) => !(r.clientId && especiais.has(r.clientId)) && sc.members.has(r.userId) && (sc.isAdmin || r.userId === sc.requester.id || (r.clientId !== null && sc.clientIds!.has(r.clientId))),
    );
  }

  /** Quanto dado pessoal o MCP entregou à IA, por empresa. Só números; soma as chamadas mais recentes do período. */
  async dadosPessoais(requesterId: string, f: ConsultasFilter): Promise<{ empresas: (ResumoDados & { clientName: string | null })[]; chamadasLidas: number; haMais: boolean }> {
    const sc = await this.scope(requesterId);
    const found = await this.buscar(sc, f, MAX_RESUMO);
    const lidas = found.slice(0, MAX_RESUMO);
    const nomes = new Map((await this.clients.list()).map((c) => [c.id, c.name]));
    const empresas = somarPorEmpresa(lidas.filter((r) => sc.isAdmin || (r.clientId !== null && sc.clientIds!.has(r.clientId)))).map((r) => ({ ...r, clientName: r.clientId ? (nomes.get(r.clientId) ?? 'empresa removida') : null }));
    await this.audit.log({ actorUserId: sc.requester.id, tokenId: null, clientId: f.empresa ?? null, action: 'consultas.dados-pessoais', result: 'ok', detail: `empresas=${empresas.length}` });
    return { empresas, chamadasLidas: lidas.length, haMais: found.length > MAX_RESUMO };
  }

  async list(requesterId: string, f: ConsultasFilter): Promise<{ rows: ConsultaRow[]; nextBefore: string | null }> {
    const sc = await this.scope(requesterId);
    const limit = Math.min(Math.max(Math.trunc(f.limit ?? 100) || 100, 1), 500);
    const found = await this.buscar(sc, f, limit);
    const page = found.slice(0, limit);
    const byId = new Map((await this.clients.list()).map((c) => [c.id, c]));
    const rows = page.map<ConsultaRow>((r) => ({
      id: r.id,
      at: r.at,
      userId: r.userId,
      userName: sc.members.get(r.userId)?.name || sc.members.get(r.userId)?.username || '?',
      channel: r.channel,
      clientId: r.clientId,
      clientName: r.clientId ? (byId.get(r.clientId)?.name ?? 'empresa removida') : null,
      clientEnvironment: r.clientId ? (byId.get(r.clientId)?.environment ?? null) : null,
      tool: r.tool,
      outcome: r.outcome,
      detail: r.detail,
      rows: r.rows,
      integracaoCodUsu: r.integracaoCodUsu ?? null,
      ms: r.ms,
      args: this.toolCalls.argsOf(r),
    }));
    await this.audit.log({
      actorUserId: sc.requester.id,
      tokenId: null,
      clientId: f.empresa ?? null,
      action: 'consultas.list',
      result: 'ok',
      detail: `usuario=${f.usuario ?? 'equipe'} itens=${rows.length}`,
    });
    // próxima página: tudo antes da última linha mostrada (1 ms antes, para não repetir)
    const next = found.length > limit ? new Date(Date.parse(page[page.length - 1].at) - 1).toISOString() : null;
    return { rows, nextBefore: next };
  }
}
