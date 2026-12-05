import { Injectable, NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import {
  AgentTokenPublic,
  AgentTokenRecord,
  TokenPurpose,
  toTokenPublic,
} from './token.types';
import {
  generateToken,
  hashSecret,
  parseToken,
  safeHashEqual,
} from './token.util';

const TOKENS = 'agent_tokens';
/** Validade máxima (e padrão) de token fixo criado pelo usuário. */
export const MAX_TOKEN_DAYS = 90;

export interface CreateTokenInput {
  userId: string;
  name: string;
  clientIds?: string[] | null;
  /** 'read' = teto de leitura; demais valores seguem a concessão. */
  maxAccess?: 'read' | 'write' | null;
  expiresInDays?: number | null;
  /**
   * Uso dedicado (ex.: 'whatsapp'); só o sistema define, nunca o usuário. O token de uso
   * dedicado segue a vida do vínculo (sem o teto de 90 dias).
   */
  purpose?: TokenPurpose | null;
}

export interface CreatedToken {
  token: AgentTokenPublic;
  plaintext: string; // mostrado UMA vez
}

@Injectable()
export class TokensService {
  constructor(private readonly store: StoreService) {}

  async create(input: CreateTokenInput): Promise<CreatedToken> {
    const nt = generateToken();
    const now = new Date();
    // Token do usuário: validade obrigatória, no máximo 90 dias (padrão 90).
    const days = input.purpose
      ? input.expiresInDays && input.expiresInDays > 0 ? input.expiresInDays : null
      : Math.min(MAX_TOKEN_DAYS, input.expiresInDays && input.expiresInDays > 0 ? input.expiresInDays : MAX_TOKEN_DAYS);
    const expiresAt = days ? new Date(now.getTime() + days * 86400_000).toISOString() : null;
    const record: AgentTokenRecord = {
      id: nt.id,
      userId: input.userId,
      name: (input.name ?? 'token').trim() || 'token',
      secretHash: hashSecret(nt.secret),
      clientIds:
        input.clientIds && input.clientIds.length > 0 ? input.clientIds : null,
      maxAccess: input.maxAccess === 'read' ? 'read' : null,
      purpose: input.purpose ?? null,
      expiresAt,
      active: true,
      createdAt: now.toISOString(),
      lastUsedAt: null,
    };
    await this.store.mutate<AgentTokenRecord, true>(TOKENS, (rows) => ({
      rows: [...rows, record],
      result: true,
    }));
    return { token: toTokenPublic(record), plaintext: nt.plaintext };
  }

  async listByUser(userId: string): Promise<AgentTokenPublic[]> {
    const rows = await this.store.readAll<AgentTokenRecord>(TOKENS);
    return rows.filter((r) => r.userId === userId).map(toTokenPublic);
  }

  async findById(id: string): Promise<AgentTokenRecord | undefined> {
    const rows = await this.store.readAll<AgentTokenRecord>(TOKENS);
    return rows.find((r) => r.id === id);
  }

  /** Revoga (desativa) um token do usuário. */
  async revoke(userId: string, id: string): Promise<void> {
    const changed = await this.store.mutate<AgentTokenRecord, boolean>(
      TOKENS,
      (rows) => {
        const idx = rows.findIndex((r) => r.id === id && r.userId === userId);
        if (idx < 0) return { rows, result: false };
        const next = [...rows];
        next[idx] = { ...rows[idx], active: false };
        return { rows: next, result: true };
      },
    );
    if (!changed) throw new NotFoundException('token não encontrado');
  }

  /** Marca o uso dedicado de tokens já existentes (migração). Devolve quantos mudaram. */
  async markPurpose(ids: string[], purpose: TokenPurpose): Promise<number> {
    const wanted = new Set(ids);
    if (wanted.size === 0) return 0;
    return this.store.mutate<AgentTokenRecord, number>(TOKENS, (rows) => {
      let n = 0;
      const next = rows.map((r) => {
        if (!wanted.has(r.id) || r.purpose === purpose) return r;
        n++;
        return { ...r, purpose };
      });
      return { rows: n ? next : rows, result: n };
    });
  }

  async removeByUser(userId: string): Promise<void> {
    await this.store.mutate<AgentTokenRecord, true>(TOKENS, (rows) => ({
      rows: rows.filter((r) => r.userId !== userId),
      result: true,
    }));
  }

  /**
   * Verifica um token em claro: formato, existência, segredo (tempo constante),
   * ativo e validade. Atualiza lastUsedAt. Retorna o registro ou null.
   */
  /** Como verifyAndTouch, sem gravar o último uso (chamadas de alto volume, ex.: auditoria). */
  async verify(plaintext: string): Promise<AgentTokenRecord | null> {
    const parsed = parseToken(plaintext);
    if (!parsed) return null;
    const rec = (await this.store.readAll<AgentTokenRecord>(TOKENS)).find((r) => r.id === parsed.id);
    if (!rec || !rec.active) return null;
    if (!safeHashEqual(rec.secretHash, hashSecret(parsed.secret))) return null;
    if (rec.expiresAt && Date.parse(rec.expiresAt) <= Date.now()) return null;
    return rec;
  }

  async verifyAndTouch(plaintext: string): Promise<AgentTokenRecord | null> {
    const parsed = parseToken(plaintext);
    if (!parsed) return null;
    const rows = await this.store.readAll<AgentTokenRecord>(TOKENS);
    const rec = rows.find((r) => r.id === parsed.id);
    if (!rec || !rec.active) return null;
    if (!safeHashEqual(rec.secretHash, hashSecret(parsed.secret))) return null;
    if (rec.expiresAt && Date.parse(rec.expiresAt) <= Date.now()) return null;

    // Touch do lastUsedAt. É aguardado (para ser observável de forma
    // determinística), mas best-effort: um erro de escrita não falha a
    // verificação do token.
    try {
      await this.store.mutate<AgentTokenRecord, true>(TOKENS, (all) => {
        const idx = all.findIndex((r) => r.id === rec.id);
        if (idx >= 0) {
          const next = [...all];
          next[idx] = { ...all[idx], lastUsedAt: new Date().toISOString() };
          return { rows: next, result: true };
        }
        return { rows: all, result: true };
      });
    } catch {
      /* best-effort: não falha a verificação por erro de escrita */
    }

    return rec;
  }
}
