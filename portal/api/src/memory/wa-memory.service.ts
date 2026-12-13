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
export function sanitizeMemory(raw: string): string | null {
  let t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/\b(senha|password|passwd|credencia|api[ _-]?key|secret)\b/i.test(t)) return null;
  t = t
    .replace(/\b(?:smcp(?:oauth)?|aim|sk|ghp|xox[a-z])[_-][A-Za-z0-9_-]{8,}/g, MASK)
    .replace(/\bBearer\s+\S+/gi, MASK)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, MASK)
    // CPF/CNPJ/telefone/linha digitável/PIX: qualquer sequência longa de dígitos, com ou sem pontuação
    .replace(/\+?\d[\d .()/-]{7,}\d/g, (m) => (m.replace(/\D/g, '').length >= 8 ? MASK : m));
  t = t.slice(0, WA_MEMORY_MAX_CHARS).trim();
  if (!t.replace(new RegExp(MASK.replace(/[[\]]/g, '\\$&'), 'g'), '').replace(/[\s.,;:!?-]/g, '')) return null;
  return t;
}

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

  constructor(
    private readonly memory: MemoryService,
    private readonly wa: WaLoginService,
    private readonly clients: ClientsService,
    private readonly store: StoreService,
    private readonly audit: AuditService,
  ) {}

  /** Pessoa + empresa atendidas agora e o escopo dela; null = sem memória (desligada, sem sessão...). */
  private async scopeOf(input: { instance: string; phone: string }) {
    if (!this.memory.configured()) return null;
    const who = await this.wa.speaker(input);
    if (!who) return null;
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

  /** Lembranças da pessoa (mais recentes primeiro), já sem as vencidas. */
  async ler(input: { instance: string; phone: string }): Promise<{ ativa: boolean; lembrancas: string[] }> {
    const s = await this.scopeOf(input);
    if (!s) return { ativa: false, lembrancas: [] };
    const pages = await this.memory.listScoped(s.userId, s.workspace, s.project, WA_MEMORY_READ_LIMIT);
    const limite = Date.now() - s.days * 86_400_000;
    const vencidas = pages.filter((p) => (writtenAt(p.path) ?? Infinity) < limite);
    for (const p of vencidas) await this.memory.deleteScoped(s.userId, s.workspace, s.project, p.path).catch(() => false);
    const lembrancas = pages
      .filter((p) => !vencidas.includes(p))
      .map((p) => sanitizeMemory(p.text))
      .filter((t): t is string => !!t);
    // leitura acontece a cada pergunta: registra no máximo uma vez por hora por pessoa e escopo
    const chave = `${s.userId}|${s.project}`;
    if (Date.now() - (this.lidas.get(chave) ?? 0) >= 3_600_000) {
      this.lidas.set(chave, Date.now());
      await this.trail('wa.memoria.ler', s, lembrancas.length);
    }
    return { ativa: true, lembrancas };
  }

  /** Grava uma lembrança da pessoa (texto limpo). gravada=false quando não há o que guardar. */
  async lembrar(input: { instance: string; phone: string; texto: string }): Promise<{ gravada: boolean }> {
    const s = await this.scopeOf(input);
    if (!s) return { gravada: false };
    const texto = sanitizeMemory(input.texto);
    if (!texto) return { gravada: false };
    const atuais = await this.memory.listScoped(s.userId, s.workspace, s.project, WA_MEMORY_READ_LIMIT);
    if (atuais.some((p) => p.text.trim().toLowerCase() === texto.toLowerCase())) return { gravada: false };
    await this.memory.writeScoped(s.userId, s.workspace, s.project, texto);
    await this.record(s);
    await this.trail('wa.memoria.gravar', s, 1);
    return { gravada: true };
  }

  /** /esquecer: apaga toda a memória da pessoa naquela empresa e naquele número. */
  async esquecer(input: { instance: string; phone: string }): Promise<{ apagadas: number; ativa: boolean }> {
    const s = await this.scopeOf(input);
    if (!s) return { apagadas: 0, ativa: false };
    const apagadas = await this.apagarProjeto(s.userId, s.workspace, s.project);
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
