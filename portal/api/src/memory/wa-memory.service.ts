import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ClientsService } from '../clients/clients.service';
import { waMemoryDaysOf } from '../clients/client.types';
import { AuditService } from '../audit/audit.service';
import { StoreService } from '../store/store.service';
import { WaLoginService } from '../wa-login/wa-login.service';
import { MemoryService } from './memory.service';

/** Índice dos escopos já usados (para apagar tudo de um usuário excluído). Sem conteúdo. */
export const WA_MEMORY_SCOPES = 'wa_memory_scopes';
export interface WaMemoryScopeRecord {
  userId: string;
  clientId: string;
  workspace: string;
  project: string;
}

/** Lembranças lidas por pergunta (as mais recentes) e tamanho máximo de cada uma. */
export const WA_MEMORY_READ_LIMIT = 30;
export const WA_MEMORY_MAX_CHARS = 300;
/**
 * Orçamento de caracteres da memória de cada pessoa (como no Hermes). Cheia, o lembrar não grava:
 * o modelo consolida com substituir/esquecer em vez de só acrescentar.
 */
export const WA_MEMORY_BUDGET_CHARS = 2200;
/** Formato do id curto de uma lembrança (o final do caminho `notes/mem-<ms>-<id>.md`). */
export const WA_MEMORY_ID = /^[A-Za-z0-9_-]{1,40}$/;
const MASK = '[protegido]';

/**
 * Escopo da memória de uma pessoa no WhatsApp: empresa + número do WhatsApp (instância) + pessoa.
 * Montado SÓ aqui, a partir do que o portal confirmou (speaker); nunca do texto da mensagem nem
 * do modelo. A instância entra como hash (o nome dela contém o telefone do chip).
 */
export function waMemoryScope(clientId: string, instance: string, userId: string): { workspace: string; project: string } {
  if (!clientId || !instance || !userId) throw new Error('escopo da memória incompleto');
  const chip = createHash('sha256').update(instance).digest('hex').slice(0, 12);
  return { workspace: `wa-${clientId}`, project: `wa-${chip}-${userId}` };
}

/**
 * Limpa o texto antes de gravar: nada de segredo nem dado pessoal. Devolve null quando não
 * sobra nada útil ou quando o texto fala de senha/credencial (não se guarda nem mascarado).
 */
/**
 * Listas e faixas de TOP ("TOPs 8000-8003", "TOPs 55 97 123") são configuração, não dado pessoal:
 * só passam com a palavra TOP logo antes, sem ponto, barra ou parênteses (CPF, data, telefone com DDD)
 * e com grupos de até 5 dígitos.
 */
function codigosDeTop(run: string, antes: string): boolean {
  if (!/\btops?\s*[:=]?[\s\d,e-]*$/i.test(antes)) return false;
  if (/[.()/+]/.test(run)) return false;
  return run.split(/[\s-]+/).every((g) => /^\d{1,5}$/.test(g));
}

/**
 * Mascara token, e-mail e qualquer sequência longa de dígitos (CPF/CNPJ/telefone/linha digitável/PIX),
 * exceto códigos de TOP. Usado pela memória e pelo histórico de conversas.
 */
export function maskSensitive(raw: string): string {
  return String(raw ?? '')
    .replace(/\b(?:smcp(?:oauth)?|aim|sk|ghp|xox[a-z])[_-][A-Za-z0-9_-]{8,}/g, MASK)
    .replace(/\bBearer\s+\S+/gi, MASK)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, MASK)
    // CPF/CNPJ/telefone/linha digitável/PIX: qualquer sequência longa de dígitos, com ou sem pontuação
    .replace(/\+?\d[\d .()/-]{7,}\d/g, (m, at: number, all: string) => (m.replace(/\D/g, '').length >= 8 && !codigosDeTop(m, all.slice(Math.max(0, at - 25), at)) ? MASK : m));
}

/** Palavras que indicam segredo: a memória não guarda; o histórico mascara o resto da frase. */
export const SECRET_WORDS = /\b(senha|password|passwd|credencia|api[ _-]?key|secret)\b/i;

export function sanitizeMemory(raw: string): string | null {
  let t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (SECRET_WORDS.test(t)) return null;
  t = maskSensitive(t);
  t = t.slice(0, WA_MEMORY_MAX_CHARS).trim();
  if (!t.replace(new RegExp(MASK.replace(/[[\]]/g, '\\$&'), 'g'), '').replace(/[\s.,;:!?-]/g, '')) return null;
  return t;
}

/** Id curto da lembrança, lido do caminho `notes/mem-<ms>-<id>.md`; null quando o caminho não é desse formato. */
export function memoryIdOf(path: string): string | null {
  const m = /^notes\/mem-\d{10,}-([A-Za-z0-9_-]{1,40})\.md$/.exec(String(path ?? ''));
  return m ? m[1] : null;
}

/** Texto para comparar lembranças: sem acento, minúsculas, pontuação e espaços viram um espaço. */
export function normalizeMemory(t: string): string {
  return String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** `a` contém `b` em palavras inteiras ("filial 25" não contém "filial 2"). */
function contem(a: string, b: string): boolean {
  return !!b && ` ${a} `.includes(` ${b} `);
}

interface Lembranca { path: string; id: string | null; texto: string }
const tamanho = (itens: Lembranca[]) => itens.reduce((n, i) => n + i.texto.length, 0);

/** Momento da gravação, lido do caminho `notes/mem-<ms>-<id>.md` (o service é quem grava). */
function writtenAt(path: string): number | null {
  const m = /mem-(\d{10,})-/.exec(path);
  return m ? Number(m[1]) : null;
}

/**
 * Memória de longo prazo do assistente do WhatsApp (issue #106). O serviço do WhatsApp só informa
 * instância + telefone; quem é a pessoa e qual empresa ela está usando vem do portal
 * (WaLoginService.speaker), com as mesmas regras do atendimento. Opt-in por empresa
 * (features.whatsapp.memoria). Auditoria sem o conteúdo.
 */
@Injectable()
export class WaMemoryService {
  private readonly lidas = new Map<string, number>();
  /** Escopos em que um lembrar foi recusado por falta de espaço (a próxima leitura avisa o modelo). */
  private readonly cheias = new Set<string>();

  constructor(
    private readonly memory: MemoryService,
    private readonly wa: WaLoginService,
    private readonly clients: ClientsService,
    private readonly store: StoreService,
    private readonly audit: AuditService,
  ) {}

  /** Pessoa + empresa atendidas agora e o escopo dela; null = sem memória (desligada, sem sessão...). */
  private async scopeOf(input: { instance: string; phone: string; empresa?: string }) {
    if (!this.memory.configured()) return null;
    const who = await this.wa.speaker(input);
    if (!who) return null;
    // revisão feita depois da conversa: se a pessoa já trocou de empresa, não lê nem grava na nova
    if (input.empresa && input.empresa !== who.clientId) return null;
    const client = await this.clients.findRecord(who.clientId);
    if (!client?.active || client.features?.whatsapp?.enabled !== true || client.features?.whatsapp?.memoria !== true) return null;
    return { ...who, days: waMemoryDaysOf(client.features), ...waMemoryScope(who.clientId, input.instance, who.userId) };
  }

  private async record(s: { userId: string; clientId: string; workspace: string; project: string }): Promise<void> {
    await this.store.mutate<WaMemoryScopeRecord, true>(WA_MEMORY_SCOPES, (rows) =>
      rows.some((r) => r.workspace === s.workspace && r.project === s.project)
        ? { rows, result: true }
        : { rows: [...rows, { userId: s.userId, clientId: s.clientId, workspace: s.workspace, project: s.project }], result: true },
    );
  }

  private async trail(action: string, s: { userId: string; clientId: string | null }, itens: number): Promise<void> {
    // quem e quanto; nunca o texto
    await this.audit.log({ actorUserId: s.userId, tokenId: null, clientId: s.clientId, action, result: 'ok', detail: `itens=${itens}` });
  }

  private chave(s: { userId: string; workspace: string; project: string }): string {
    return `${s.userId}|${s.workspace}|${s.project}`;
  }

  /** Lembranças vigentes da pessoa (mais recentes primeiro); apaga as vencidas pelo caminho. */
  private async vigentes(s: { userId: string; workspace: string; project: string; days: number }): Promise<Lembranca[]> {
    const pages = await this.memory.listScoped(s.userId, s.workspace, s.project, WA_MEMORY_READ_LIMIT);
    const limite = Date.now() - s.days * 86_400_000;
    const vencidas = pages.filter((p) => (writtenAt(p.path) ?? Infinity) < limite);
    for (const p of vencidas) await this.memory.deleteScoped(s.userId, s.workspace, s.project, p.path).catch(() => false);
    return pages
      .filter((p) => !vencidas.includes(p))
      .map((p) => ({ path: p.path, id: memoryIdOf(p.path), texto: sanitizeMemory(p.text) }))
      .filter((p): p is Lembranca => !!p.texto);
  }

  /**
   * Lembranças da pessoa (mais recentes primeiro), já sem as vencidas, com o id curto de cada uma
   * e o uso do orçamento. `cheia` = um lembrar foi recusado por falta de espaço (ou o uso chegou ao limite).
   */
  async ler(input: { instance: string; phone: string; empresa?: string }): Promise<{
    ativa: boolean; lembrancas: string[]; itens?: { id: string; texto: string }[]; usados?: number; limite?: number; cheia?: boolean;
  }> {
    const s = await this.scopeOf(input);
    if (!s) return { ativa: false, lembrancas: [] };
    const vigentes = await this.vigentes(s);
    const lembrancas = vigentes.map((p) => p.texto);
    const usados = tamanho(vigentes);
    // leitura acontece a cada pergunta: registra no máximo uma vez por hora por pessoa e escopo
    const chave = `${s.userId}|${s.project}`;
    if (Date.now() - (this.lidas.get(chave) ?? 0) >= 3_600_000) {
      this.lidas.set(chave, Date.now());
      await this.trail('wa.memoria.ler', s, lembrancas.length);
    }
    return {
      ativa: true,
      lembrancas,
      itens: vigentes.map((p) => ({ id: p.id ?? '', texto: p.texto })),
      usados,
      limite: WA_MEMORY_BUDGET_CHARS,
      cheia: this.cheias.has(this.chave(s)) || usados >= WA_MEMORY_BUDGET_CHARS,
    };
  }

  /**
   * Grava uma lembrança da pessoa (texto limpo). gravada=false quando não há o que guardar, quando
   * uma existente já contém o texto (repetida) ou quando estouraria o orçamento (cheia). Se o texto
   * novo contém lembranças existentes, ele as substitui em vez de acrescentar.
   */
  async lembrar(input: { instance: string; phone: string; empresa?: string; texto: string }): Promise<{ gravada: boolean; motivo?: 'repetida' | 'cheia'; substituiu?: number }> {
    const s = await this.scopeOf(input);
    if (!s) return { gravada: false };
    const texto = sanitizeMemory(input.texto);
    if (!texto) return { gravada: false };
    const novo = normalizeMemory(texto);
    if (!novo) return { gravada: false };
    const atuais = await this.vigentes(s);
    // Só o texto igual conta como repetido. Uma lembrança que apenas CONTÉM o texto novo não basta:
    // "Não prefere tabelas" contém "prefere tabelas", e descartar o novo perderia a mudança de opinião.
    if (atuais.some((p) => normalizeMemory(p.texto) === novo)) return { gravada: false, motivo: 'repetida' };
    const contidas = atuais.filter((p) => contem(novo, normalizeMemory(p.texto)));
    if (tamanho(atuais) - tamanho(contidas) + texto.length > WA_MEMORY_BUDGET_CHARS) {
      this.cheias.add(this.chave(s));
      return { gravada: false, motivo: 'cheia' };
    }
    // grava antes de apagar: se o apagar falhar, sobra uma duplicada, nunca se perde a lembrança
    await this.memory.writeScoped(s.userId, s.workspace, s.project, texto);
    for (const p of contidas) await this.memory.deleteScoped(s.userId, s.workspace, s.project, p.path).catch(() => false);
    this.cheias.delete(this.chave(s));
    await this.record(s);
    await this.trail('wa.memoria.gravar', s, 1 + contidas.length);
    return contidas.length ? { gravada: true, substituiu: contidas.length } : { gravada: true };
  }

  /**
   * Troca o texto de UMA lembrança, pelo id curto. O id só é procurado entre as páginas do escopo da
   * própria pessoa (o caminho sai da listagem desse escopo, nunca de fora); formato inválido nem chega
   * ao ai-memory. Lembranças contidas no texto novo também saem (consolidação).
   */
  async substituir(input: { instance: string; phone: string; empresa?: string; id: string; texto: string }): Promise<{ substituida: boolean; motivo?: 'id' | 'inexistente' | 'vazia' | 'cheia' }> {
    if (!WA_MEMORY_ID.test(String(input.id ?? ''))) return { substituida: false, motivo: 'id' };
    const s = await this.scopeOf(input);
    if (!s) return { substituida: false };
    const texto = sanitizeMemory(input.texto);
    const novo = texto ? normalizeMemory(texto) : '';
    if (!texto || !novo) return { substituida: false, motivo: 'vazia' };
    const atuais = await this.vigentes(s);
    const alvo = atuais.find((p) => p.id === input.id);
    if (!alvo) return { substituida: false, motivo: 'inexistente' };
    const sai = [alvo, ...atuais.filter((p) => p !== alvo && contem(novo, normalizeMemory(p.texto)))];
    if (tamanho(atuais) - tamanho(sai) + texto.length > WA_MEMORY_BUDGET_CHARS) {
      this.cheias.add(this.chave(s));
      return { substituida: false, motivo: 'cheia' };
    }
    await this.memory.writeScoped(s.userId, s.workspace, s.project, texto);
    for (const p of sai) await this.memory.deleteScoped(s.userId, s.workspace, s.project, p.path).catch(() => false);
    this.cheias.delete(this.chave(s));
    await this.record(s);
    await this.trail('wa.memoria.substituir', s, sai.length);
    return { substituida: true };
  }

  /** Apaga UMA lembrança da pessoa pelo id curto (mesmas regras de escopo do substituir). */
  async esquecerItem(input: { instance: string; phone: string; empresa?: string; id: string }): Promise<{ apagada: boolean }> {
    if (!WA_MEMORY_ID.test(String(input.id ?? ''))) return { apagada: false };
    const s = await this.scopeOf(input);
    if (!s) return { apagada: false };
    const alvo = (await this.vigentes(s)).find((p) => p.id === input.id);
    if (!alvo) return { apagada: false };
    const apagada = await this.memory.deleteScoped(s.userId, s.workspace, s.project, alvo.path);
    if (apagada) {
      this.cheias.delete(this.chave(s));
      await this.trail('wa.memoria.esquecer-item', s, 1);
    }
    return { apagada };
  }

  /** /esquecer: apaga toda a memória da pessoa naquela empresa e naquele número. */
  async esquecer(input: { instance: string; phone: string }): Promise<{ apagadas: number; ativa: boolean }> {
    const s = await this.scopeOf(input);
    if (!s) return { apagadas: 0, ativa: false };
    const apagadas = await this.apagarProjeto(s.userId, s.workspace, s.project);
    this.cheias.delete(this.chave(s));
    await this.trail('wa.memoria.esquecer', s, apagadas);
    return { apagadas, ativa: true };
  }

  /** Usuário excluído: apaga a memória dele em todas as empresas e números. */
  async esquecerUsuario(userId: string): Promise<number> {
    if (!this.memory.configured()) return 0;
    const escopos = (await this.store.readAll<WaMemoryScopeRecord>(WA_MEMORY_SCOPES)).filter((r) => r.userId === userId);
    let total = 0;
    for (const e of escopos) total += await this.apagarProjeto(userId, e.workspace, e.project);
    await this.store.mutate<WaMemoryScopeRecord, true>(WA_MEMORY_SCOPES, (rows) => ({ rows: rows.filter((r) => r.userId !== userId), result: true }));
    if (escopos.length) await this.trail('wa.memoria.usuario-excluido', { userId, clientId: null }, total);
    return total;
  }

  private async apagarProjeto(userId: string, workspace: string, project: string): Promise<number> {
    let apagadas = 0;
    // em lotes: memory_recent devolve só as mais recentes
    for (let rodada = 0; rodada < 50; rodada++) {
      const pages = await this.memory.listScoped(userId, workspace, project, 50);
      if (!pages.length) break;
      let nesta = 0;
      for (const p of pages) if (await this.memory.deleteScoped(userId, workspace, project, p.path)) nesta++;
      apagadas += nesta;
      if (!nesta) break;
    }
    return apagadas;
  }
}
