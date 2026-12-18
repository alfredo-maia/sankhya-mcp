import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { ClientsService } from '../clients/clients.service';
import { waMemoryDaysOf } from '../clients/client.types';
import { AuditService } from '../audit/audit.service';
import { GrantsService } from '../grants/grants.service';
import { StoreService } from '../store/store.service';
import { TokensService } from '../tokens/tokens.service';
import { UsersService } from '../users/users.service';
import { VaultService } from '../vault/vault.service';
import { WaLoginService } from '../wa-login/wa-login.service';
import { maskSensitive, normalizeMemory } from './wa-memory.service';

/** Limites do histórico de conversas do WhatsApp. */
export const WA_HISTORICO_MAX_TURNOS = 500;
export const WA_HISTORICO_MAX_PERGUNTA = 1000;
export const WA_HISTORICO_MAX_RESPOSTA = 2000;
export const WA_HISTORICO_TRECHO = 400;
export const WA_HISTORICO_MAX_RESULTADOS = 5;
const MASK = '[protegido]';

/**
 * Coleção de UMA pessoa (todas as empresas e números dela): cada gravação reescreve no máximo
 * 500 turnos, nunca o histórico de todo mundo. O nome leva um hash do userId, não o id.
 */
export function waHistoricoCollection(userId: string): string {
  if (!userId) throw new Error('histórico sem pessoa');
  return `wa_historico_${createHash('sha256').update(userId).digest('hex').slice(0, 32)}`;
}

/**
 * Um turno guardado. Só ids, datas e o hash da instância ficam em claro; pergunta e resposta vão
 * juntas, cifradas pelo cofre do portal (como tool_calls.argsEnc).
 */
export interface WaTurnoRecord {
  id: string;
  userId: string;
  clientId: string;
  /** Hash da instância (o nome dela contém o telefone do chip). */
  chip: string;
  at: string;
  /** Validade calculada na gravação (dias da memória da empresa; padrão 90). */
  expiraEm: string;
  enc: string;
}

export interface WaTurnoEncontrado {
  data: string;
  pergunta: string;
  resposta: string;
}

/** Identidade que o gateway repassa na busca: o token da sessão e a empresa ativa. Nunca o userId. */
export interface WaHistoricoIdent {
  agentToken?: string;
  oauthToken?: string;
  clientId: string;
}

// Frase com senha/credencial: o resto da frase vira [protegido] (o turno é guardado, o segredo não).
const SEGREDO = /\b(senha|password|passwd|credencia\w*|api[ _-]?key|secret|token)\b[^.!?\n]*/gi;

/** Limpa o texto do turno: mascara segredo e dado pessoal (não descarta) e corta no tamanho. */
export function mascararTurno(raw: string, max: number): string {
  const t = maskSensitive(String(raw ?? '').replace(SEGREDO, (_m, palavra: string) => `${palavra} ${MASK}`))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t.slice(0, max).trim();
}

// Palavras que não ajudam a achar a conversa ("aquele relatório de ontem" -> "relatorio").
const VAZIAS = new Set(
  ('a o as os e de da do das dos em no na nos nas um uma uns umas que para pra pro por com sem se me eu voce ele ela '
    + 'meu minha seu sua isso isto esse essa este esta aquele aquela aquilo mesmo mesma ontem hoje anteontem semana '
    + 'passada passado mes ano antes anterior ultima ultimo ultimas ultimos conversa conversamos falamos pedi pediu '
    + 'mandei mandou vez qual quais como quando onde foi era tinha sobre ai la aqui ja nao sim ou mais').split(' '),
);

/** Termos da busca: sem acento, minúsculos, sem palavras vazias, sem repetição. */
export function termosDaBusca(q: string): string[] {
  const out: string[] = [];
  for (const w of normalizeMemory(q).split(' ')) {
    if (!w || VAZIAS.has(w) || (w.length < 3 && !/\d/.test(w)) || out.includes(w)) continue;
    out.push(w);
  }
  return out.slice(0, 12);
}

/** Pontos de um turno: termos achados (palavra inteira vale 1, começo de palavra 0,5). */
export function pontosDoTurno(termos: string[], texto: string): number {
  const palavras = normalizeMemory(texto).split(' ');
  let pontos = 0;
  for (const t of termos) {
    if (palavras.includes(t)) pontos += 1;
    else if (palavras.some((p) => p.startsWith(t) || (t.length >= 5 && t.startsWith(p) && p.length >= 4))) pontos += 0.5;
  }
  return pontos;
}

const trecho = (t: string) => (t.length > WA_HISTORICO_TRECHO ? `${t.slice(0, WA_HISTORICO_TRECHO - 1).trimEnd()}…` : t);

/**
 * Histórico pesquisável das conversas do assistente do WhatsApp (no espírito do session_search
 * do Hermes): cada pergunta e resposta final viram um turno, cifrado em repouso, guardado por
 * pessoa + empresa + número. O assistente só consulta sob demanda (sankhya_conversas_buscar),
 * sem carregar tudo no prompt.
 *
 * - Gravação: o serviço do WhatsApp manda instância + telefone; a pessoa e a empresa saem da
 *   sessão dela no portal (WaLoginService.speaker). Só com a memória do WhatsApp ligada na
 *   empresa (features.whatsapp.memoria). Nada do banco do Evolution é lido ou alterado.
 * - Busca: o gateway manda só o token da sessão do WhatsApp e a empresa ativa; a pessoa sai do
 *   token. Como o gateway não conhece instância nem telefone, a busca cobre as conversas da
 *   pessoa NESSA empresa (de qualquer número dela), nunca de outra pessoa ou empresa.
 * - Auditoria sem conteúdo: wa.historico.gravar (no máximo 1 por hora por pessoa e empresa, com a
 *   contagem), wa.historico.buscar e wa.historico.apagar.
 */
@Injectable()
export class WaHistoricoService {
  /** Turnos gravados desde a última linha de auditoria, por pessoa+empresa. */
  private readonly gravados = new Map<string, { desde: number; n: number }>();

  constructor(
    private readonly store: StoreService,
    private readonly vault: VaultService,
    private readonly wa: WaLoginService,
    private readonly clients: ClientsService,
    private readonly tokens: TokensService,
    private readonly users: UsersService,
    private readonly grants: GrantsService,
    private readonly audit: AuditService,
  ) {}

  private async trail(action: string, s: { userId: string; clientId: string | null; tokenId?: string | null }, itens: number): Promise<void> {
    // quem e quanto; nunca o texto
    await this.audit.log({ actorUserId: s.userId, tokenId: s.tokenId ?? null, clientId: s.clientId, action, result: 'ok', detail: `itens=${itens}` });
  }

  /** Empresa com a memória do WhatsApp ligada: devolve os dias de validade; null = desligada. */
  private async diasDe(clientId: string): Promise<number | null> {
    const c = await this.clients.findRecord(clientId);
    if (!c?.active || c.features?.whatsapp?.enabled !== true || c.features?.whatsapp?.memoria !== true) return null;
    return waMemoryDaysOf(c.features);
  }

  /** Grava um turno (best-effort do lado do WhatsApp). gravado=false: sem sessão, opt-in desligado ou vazio. */
  async registrar(input: { instance: string; phone: string; pergunta: string; resposta: string }): Promise<{ gravado: boolean }> {
    const who = await this.wa.speaker(input);
    if (!who) return { gravado: false };
    const dias = await this.diasDe(who.clientId);
    if (dias === null) return { gravado: false };
    const pergunta = mascararTurno(input.pergunta, WA_HISTORICO_MAX_PERGUNTA);
    const resposta = mascararTurno(input.resposta, WA_HISTORICO_MAX_RESPOSTA);
    if (!pergunta && !resposta) return { gravado: false };
    const agora = Date.now();
    const turno: WaTurnoRecord = {
      id: randomUUID(),
      userId: who.userId,
      clientId: who.clientId,
      chip: createHash('sha256').update(input.instance).digest('hex').slice(0, 12),
      at: new Date(agora).toISOString(),
      expiraEm: new Date(agora + dias * 86_400_000).toISOString(),
      enc: this.vault.encrypt(JSON.stringify({ p: pergunta, r: resposta })),
    };
    const agoraIso = turno.at;
    await this.store.mutate<WaTurnoRecord, true>(waHistoricoCollection(who.userId), (rows) => {
      // tira os vencidos e, acima do limite, os mais antigos
      const vivos = [...rows.filter((r) => r.userId === who.userId && r.expiraEm > agoraIso), turno];
      return { rows: vivos.slice(Math.max(0, vivos.length - WA_HISTORICO_MAX_TURNOS)), result: true };
    });
    const chave = `${who.userId}|${who.clientId}`;
    const g = this.gravados.get(chave) ?? { desde: 0, n: 0 };
    g.n++;
    if (agora - g.desde >= 3_600_000) {
      await this.trail('wa.historico.gravar', who, g.n);
      this.gravados.set(chave, { desde: agora, n: 0 });
    } else {
      this.gravados.set(chave, g);
    }
    return { gravado: true };
  }

  /** Quem é a pessoa (pelo token do WhatsApp) e se ela alcança a empresa pedida. */
  private async quem(ident: WaHistoricoIdent): Promise<{ userId: string; tokenId: string; clientId: string }> {
    const { agentToken, oauthToken, clientId } = ident;
    if (!agentToken) {
      if (oauthToken) throw new ForbiddenException('O histórico de conversas só está disponível no assistente do WhatsApp.');
      throw new UnauthorizedException('informe agentToken');
    }
    const t = await this.tokens.verifyAndTouch(agentToken);
    if (!t) throw new UnauthorizedException('token de agente inválido ou expirado');
    if (t.purpose !== 'whatsapp') throw new ForbiddenException('O histórico de conversas só está disponível no assistente do WhatsApp.');
    if (!t.clientIds || !t.clientIds.includes(clientId)) throw new ForbiddenException('cliente fora do escopo do token');
    const user = await this.users.findById(t.userId);
    if (!user || !user.active) throw new UnauthorizedException('usuário inexistente ou inativo');
    if (user.role !== 'admin' && !(await this.grants.accessOf(user.id, clientId))) throw new ForbiddenException('sem concessão para este cliente');
    // sessão do número da empresa: vale só enquanto o "Permite WhatsApp" estiver ligado
    if (!user.whatsappAllowed && (await this.wa.isCompanySessionToken(t.id))) throw new ForbiddenException('WhatsApp não permitido para este usuário');
    return { userId: user.id, tokenId: t.id, clientId };
  }

  /**
   * Busca nas conversas anteriores da pessoa nesta empresa: até 5 turnos, pelos termos (sem
   * acento) e pela recência. Sem termos úteis ("o que conversamos ontem"), os mais recentes.
   */
  async buscar(ident: WaHistoricoIdent, q: string): Promise<{ ativa: boolean; itens: WaTurnoEncontrado[] }> {
    const s = await this.quem(ident);
    const dias = await this.diasDe(s.clientId);
    if (dias === null) return { ativa: false, itens: [] };
    const agora = Date.now();
    const desde = new Date(agora - dias * 86_400_000).toISOString();
    const agoraIso = new Date(agora).toISOString();
    const todas = await this.store.readAll<WaTurnoRecord>(waHistoricoCollection(s.userId));
    // vencidos saem do disco também na leitura (não só quando a pessoa grava de novo)
    if (todas.some((r) => r.expiraEm <= agoraIso)) await this.limparVencidos(s.userId).catch(() => 0);
    const rows = todas
      .filter((r) => r.userId === s.userId && r.clientId === s.clientId && r.expiraEm > agoraIso && r.at >= desde);
    const termos = termosDaBusca(q);
    const achados: { r: WaTurnoRecord; p: string; resp: string; pontos: number }[] = [];
    for (const r of rows) {
      let t: { p?: unknown; r?: unknown };
      try { t = JSON.parse(this.vault.decrypt(r.enc)); } catch { continue; }
      const p = typeof t.p === 'string' ? t.p : '';
      const resp = typeof t.r === 'string' ? t.r : '';
      // a pergunta pesa mais que a resposta (é o que a pessoa pediu)
      const pontos = termos.length ? pontosDoTurno(termos, p) * 2 + pontosDoTurno(termos, resp) : 1;
      if (pontos > 0) achados.push({ r, p, resp, pontos });
    }
    // recência desempata e dá um leve bônus (até meio ponto para o mais novo do período)
    const janela = Math.max(1, dias * 86_400_000);
    const nota = (x: { r: WaTurnoRecord; pontos: number }) => x.pontos + 0.5 * Math.max(0, 1 - (agora - Date.parse(x.r.at)) / janela);
    const itens = achados
      .sort((a, b) => nota(b) - nota(a) || b.r.at.localeCompare(a.r.at))
      .slice(0, WA_HISTORICO_MAX_RESULTADOS)
      .map((x) => ({ data: x.r.at, pergunta: trecho(x.p), resposta: trecho(x.resp) }));
    await this.trail('wa.historico.buscar', s, itens.length);
    return { ativa: true, itens };
  }

  /** Remove do armazenamento os turnos vencidos da pessoa (todas as empresas). */
  async limparVencidos(userId: string): Promise<number> {
    const agoraIso = new Date().toISOString();
    return this.store.mutate<WaTurnoRecord, number>(waHistoricoCollection(userId), (rows) => {
      const fica = rows.filter((r) => r.expiraEm > agoraIso);
      return { rows: fica, result: rows.length - fica.length };
    });
  }

  /** /esquecer: apaga as conversas da pessoa na empresa atendida agora (de todos os números dela). */
  async apagar(input: { instance: string; phone: string }): Promise<number> {
    const who = await this.wa.speaker(input);
    if (!who) return 0;
    const n = await this.store.mutate<WaTurnoRecord, number>(waHistoricoCollection(who.userId), (rows) => {
      const fica = rows.filter((r) => !(r.userId === who.userId && r.clientId === who.clientId));
      return { rows: fica, result: rows.length - fica.length };
    });
    this.gravados.delete(`${who.userId}|${who.clientId}`);
    await this.trail('wa.historico.apagar', who, n);
    return n;
  }

  /** Usuário excluído: apaga todas as conversas dele, em todas as empresas e números. */
  async apagarUsuario(userId: string): Promise<number> {
    const n = await this.store.mutate<WaTurnoRecord, number>(waHistoricoCollection(userId), (rows) => ({ rows: [], result: rows.length }));
    for (const k of [...this.gravados.keys()]) if (k.startsWith(`${userId}|`)) this.gravados.delete(k);
    if (n) await this.trail('wa.historico.apagar', { userId, clientId: null }, n);
    return n;
  }
}
