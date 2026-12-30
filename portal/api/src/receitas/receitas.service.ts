import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { StoreService } from '../store/store.service';
import { TokensService } from '../tokens/tokens.service';
import { OauthService } from '../oauth/oauth.service';
import { GrantsService } from '../grants/grants.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { AuditService } from '../audit/audit.service';
import { sessionExpiredFor } from '../clients/client.types';
import {
  RECEITAS_COLLECTION,
  RECEITAS_MAX_EMPRESA,
  RECEITAS_MAX_PESSOAIS,
  ReceitaEscopo,
  ReceitaInput,
  ReceitaRecord,
  chaveDoNome,
  normalizeReceita,
} from './receitas';

/** Identidade que o gateway repassa: o token da sessão e a empresa ativa. Nunca o userId. */
export interface ReceitaIdent {
  agentToken?: string;
  oauthToken?: string;
  clientId: string;
}

interface Quem {
  userId: string;
  tokenId: string | null;
  isAdmin: boolean;
  clientId: string;
}

/** Item da lista (descoberta): sem os passos nem as observações. */
export interface ReceitaResumo {
  id: string;
  nome: string;
  descricao: string;
  escopo: ReceitaEscopo;
  usos: number;
  ultimoUso: string | null;
  /** true = a pessoa é a dona (pode alterar e apagar). */
  minha: boolean;
}

export type ReceitaCompleta = Omit<ReceitaRecord, 'clientId' | 'userId'> & { minha: boolean };

/** Linha da aba "Relatórios salvos" da página da empresa (admin). Sem passos nem observações. */
export interface ReceitaAdmin {
  id: string;
  nome: string;
  escopo: ReceitaEscopo;
  dono: string;
  usos: number;
  ultimoUso: string | null;
  atualizadaEm: string;
}

/**
 * Relatórios salvos por empresa e dono. A identidade vem SÓ do token (o gateway nunca manda
 * userId): o portal descobre a pessoa, confere a concessão na empresa e as regras dela (ativa,
 * "só login", prazo da sessão). Uma receita só é vista dentro da própria empresa; a pessoal, só
 * pelo dono (nem o admin a vê pelo MCP). Auditoria sem o conteúdo.
 */
@Injectable()
export class ReceitasService {
  constructor(
    private readonly store: StoreService,
    private readonly tokens: TokensService,
    private readonly oauth: OauthService,
    private readonly grants: GrantsService,
    private readonly users: UsersService,
    private readonly clients: ClientsService,
    private readonly audit: AuditService,
  ) {}

  /** Quem é a pessoa (pelo token) e se ela alcança a empresa pedida. */
  private async quem(ident: ReceitaIdent): Promise<Quem> {
    const { agentToken, oauthToken, clientId } = ident;
    let userId: string;
    let tokenId: string | null;
    let fixedToken = false;
    let sessionStartedAt: string | null = null;
    if (agentToken) {
      const t = await this.tokens.verifyAndTouch(agentToken);
      if (!t) throw new UnauthorizedException('token de agente inválido ou expirado');
      if (t.clientIds && !t.clientIds.includes(clientId)) throw new ForbiddenException('cliente fora do escopo do token');
      userId = t.userId;
      tokenId = t.id;
      fixedToken = t.purpose !== 'whatsapp';
    } else if (oauthToken) {
      const id = await this.oauth.verifyAccessToken(oauthToken);
      if (!id) throw new UnauthorizedException('token OAuth inválido ou expirado');
      if (id.clientId !== null && id.clientId !== clientId)
        throw new ForbiddenException('cliente selecionado difere do cliente autorizado neste token');
      userId = id.userId;
      tokenId = id.tokenId;
      sessionStartedAt = id.sessionStartedAt;
    } else {
      throw new UnauthorizedException('informe agentToken ou oauthToken');
    }
    const user = await this.users.findById(userId);
    if (!user || !user.active) throw new UnauthorizedException('usuário inexistente ou inativo');
    const isAdmin = user.role === 'admin';
    if (!isAdmin && !(await this.grants.accessOf(userId, clientId))) throw new ForbiddenException('sem concessão para este cliente');
    const client = await this.clients.findRecord(clientId);
    if (!client || !client.active) throw new ForbiddenException('cliente inexistente ou inativo');
    if (fixedToken && client.features?.security?.oauthOnly) throw new ForbiddenException('esta empresa só aceita agentes conectados por login');
    if (sessionExpiredFor(sessionStartedAt, client.features ?? null)) throw new UnauthorizedException('a sessão expirou para esta empresa');
    return { userId, tokenId, isAdmin: isAdmin || user.role === 'gerente', clientId };
  }

  /** A pessoa enxerga: as da empresa e as pessoais dela, sempre só desta empresa. */
  private visivel(r: ReceitaRecord, q: Quem): boolean {
    return r.clientId === q.clientId && (r.escopo === 'empresa' || r.userId === q.userId);
  }

  private async trail(q: { userId: string; tokenId: string | null; clientId: string }, action: string, detail: string): Promise<void> {
    // quem, qual e quanto; nunca nome, descrição, passos nem observações
    await this.audit.log({ actorUserId: q.userId, tokenId: q.tokenId, clientId: q.clientId, action, result: 'ok', detail });
  }

  async listar(ident: ReceitaIdent): Promise<{ itens: ReceitaResumo[] }> {
    const q = await this.quem(ident);
    const itens = (await this.store.readAll<ReceitaRecord>(RECEITAS_COLLECTION))
      .filter((r) => this.visivel(r, q))
      .sort((a, b) => b.usos - a.usos || a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((r) => ({ id: r.id, nome: r.nome, descricao: r.descricao, escopo: r.escopo, usos: r.usos, ultimoUso: r.ultimoUso, minha: r.userId === q.userId }));
    return { itens };
  }

  async ler(ident: ReceitaIdent, id: string): Promise<ReceitaCompleta> {
    const q = await this.quem(ident);
    const r = (await this.store.readAll<ReceitaRecord>(RECEITAS_COLLECTION)).find((x) => x.id === id && this.visivel(x, q));
    if (!r) throw new NotFoundException('relatório não encontrado');
    const { clientId: _c, userId, ...resto } = r;
    return { ...resto, minha: userId === q.userId };
  }

  /** Cria (sem id) ou atualiza (com id) uma receita. Escopo empresa só para admin do portal. */
  async salvar(ident: ReceitaIdent, input: ReceitaInput & { id?: string }): Promise<{ id: string; criada: boolean }> {
    const q = await this.quem(ident);
    const n = normalizeReceita(input);
    if (n.escopo === 'empresa' && !q.isAdmin)
      throw new ForbiddenException('Só o administrador do portal salva relatório para a empresa toda; salve como pessoal.');
    const agora = new Date().toISOString();
    const out = await this.store.mutate<ReceitaRecord, { id: string; criada: boolean }>(RECEITAS_COLLECTION, (rows) => {
      const atual = input.id ? rows.find((x) => x.id === input.id && this.visivel(x, q)) : undefined;
      if (input.id && !atual) throw new NotFoundException('relatório não encontrado');
      if (atual) {
        const podeAlterar = atual.escopo === 'empresa' ? q.isAdmin : atual.userId === q.userId;
        if (!podeAlterar)
          throw new ForbiddenException('Só o administrador do portal altera um relatório da empresa; salve uma cópia pessoal.');
        if (atual.escopo === 'empresa' && n.escopo === 'pessoal' && atual.userId !== q.userId)
          throw new ForbiddenException('Este relatório da empresa foi criado por outra pessoa: para torná-lo pessoal, salve uma cópia sem o id.');
      }
      // nome repetido no mesmo conjunto: aponta a existente (o modelo atualiza por id em vez de duplicar)
      const mesmoConjunto = (x: ReceitaRecord) =>
        x.clientId === q.clientId && x.escopo === n.escopo && (n.escopo === 'empresa' || x.userId === q.userId);
      const repetida = rows.find((x) => x.id !== atual?.id && mesmoConjunto(x) && chaveDoNome(x.nome) === chaveDoNome(n.nome));
      if (repetida) throw new BadRequestException(`Já existe um relatório com esse nome (id ${repetida.id}). Para atualizar, mande o id.`);
      if (!atual || atual.escopo !== n.escopo) {
        const qtd = rows.filter(mesmoConjunto).length;
        if (n.escopo === 'pessoal' && qtd >= RECEITAS_MAX_PESSOAIS)
          throw new BadRequestException(`Limite de ${RECEITAS_MAX_PESSOAIS} relatórios pessoais nesta empresa. Apague um que não use mais.`);
        if (n.escopo === 'empresa' && qtd >= RECEITAS_MAX_EMPRESA)
          throw new BadRequestException(`Limite de ${RECEITAS_MAX_EMPRESA} relatórios da empresa. Apague um que não use mais.`);
      }
      if (atual) {
        const novo: ReceitaRecord = { ...atual, ...n, atualizadaEm: agora };
        return { rows: rows.map((x) => (x.id === atual.id ? novo : x)), result: { id: atual.id, criada: false } };
      }
      const novo: ReceitaRecord = {
        id: randomUUID(), clientId: q.clientId, userId: q.userId, ...n,
        criadaEm: agora, atualizadaEm: agora, usos: 0, ultimoUso: null,
      };
      return { rows: [...rows, novo], result: { id: novo.id, criada: true } };
    });
    await this.trail(q, 'receita.salvar', `id=${out.id} ${out.criada ? 'nova' : 'atualizada'} escopo=${n.escopo} passos=${n.passos.length}`);
    return out;
  }

  /** Apaga: só o dono, ou o admin (as da empresa; as pessoais de outros ele nem enxerga). */
  async apagar(ident: ReceitaIdent, id: string): Promise<{ apagada: true }> {
    const q = await this.quem(ident);
    const escopo = await this.store.mutate<ReceitaRecord, ReceitaEscopo>(RECEITAS_COLLECTION, (rows) => {
      const r = rows.find((x) => x.id === id && this.visivel(x, q));
      if (!r) throw new NotFoundException('relatório não encontrado');
      if (r.userId !== q.userId && !q.isAdmin) throw new ForbiddenException('Só quem criou ou o administrador do portal apaga este relatório.');
      return { rows: rows.filter((x) => x.id !== id), result: r.escopo };
    });
    await this.trail(q, 'receita.apagar', `id=${id} escopo=${escopo}`);
    return { apagada: true };
  }

  /** Conta um uso (o gateway chama ao entregar a receita ao modelo). */
  async usar(ident: ReceitaIdent, id: string): Promise<{ usos: number }> {
    const q = await this.quem(ident);
    const usos = await this.store.mutate<ReceitaRecord, number>(RECEITAS_COLLECTION, (rows) => {
      const r = rows.find((x) => x.id === id && this.visivel(x, q));
      if (!r) throw new NotFoundException('relatório não encontrado');
      const novo = { ...r, usos: (r.usos ?? 0) + 1, ultimoUso: new Date().toISOString() };
      return { rows: rows.map((x) => (x.id === id ? novo : x)), result: novo.usos };
    });
    await this.trail(q, 'receita.usar', `id=${id}`);
    return { usos };
  }

  // ===== Página da empresa (admin do portal, autenticado por JWT) =====

  /** `pessoas`: o alcance de quem lê; o autor de fora aparece como quem não existe mais. */
  async listarDaEmpresa(clientId: string, pessoas: Set<string> | null = null): Promise<ReceitaAdmin[]> {
    const rows = (await this.store.readAll<ReceitaRecord>(RECEITAS_COLLECTION)).filter((r) => r.clientId === clientId);
    const nomes = new Map((await this.users.list()).filter((u) => !pessoas || pessoas.has(u.id)).map((u) => [u.id, u.username]));
    return rows
      .sort((a, b) => b.usos - a.usos || a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((r) => ({
        id: r.id, nome: r.nome, escopo: r.escopo, dono: nomes.get(r.userId) ?? '(usuário removido)',
        usos: r.usos, ultimoUso: r.ultimoUso, atualizadaEm: r.atualizadaEm,
      }));
  }

  async apagarDaEmpresa(actorId: string, clientId: string, id: string): Promise<{ apagada: true }> {
    const escopo = await this.store.mutate<ReceitaRecord, ReceitaEscopo>(RECEITAS_COLLECTION, (rows) => {
      const r = rows.find((x) => x.id === id && x.clientId === clientId);
      if (!r) throw new NotFoundException('relatório não encontrado');
      return { rows: rows.filter((x) => x.id !== id), result: r.escopo };
    });
    await this.trail({ userId: actorId, tokenId: null, clientId }, 'receita.apagar', `id=${id} escopo=${escopo} via=portal`);
    return { apagada: true };
  }
}
