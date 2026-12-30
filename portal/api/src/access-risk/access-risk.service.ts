import { createHash, randomBytes } from 'crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { AuditService } from '../audit/audit.service';
import { TokensService } from '../tokens/tokens.service';
import { AgentTokenRecord } from '../tokens/token.types';
import { nomeDoToken } from '../tokens/token.types';
import { isPrivateIp, networkOf } from './network';

const NETWORKS = 'credential_networks';
const CHALLENGES = 'access_challenges';

/** Validade da aprovação de uma rede. */
export const APPROVAL_DAYS = 30;
/** Validade do link de confirmação. */
const CHALLENGE_TTL_MS = 10 * 60_000;
/** lastSeen não é regravado a cada chamada: no máximo a cada 5 min. */
const TOUCH_EVERY_MS = 5 * 60_000;

/** Rede de onde uma credencial já foi usada (e se está aprovada). */
export interface CredentialNetworkRecord {
  id: string;
  tokenId: string;
  userId: string;
  network: string;
  lastIp: string;
  lastUserAgent: string | null;
  firstSeen: string;
  lastSeen: string;
  /** Até quando a rede vale sem nova confirmação. */
  approvedUntil: string;
  /** 'auto' = primeira rede da credencial; 'owner' = dono confirmou pelo link. */
  approvedBy: 'auto' | 'owner';
}

/** Pedido de confirmação de acesso de uma rede nova (link de uso único). */
export interface AccessChallengeRecord {
  idHash: string;
  tokenId: string;
  userId: string;
  network: string;
  ip: string;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'blocked';
  decidedAt?: string | null;
}

export interface RiskInput {
  token: AgentTokenRecord;
  clientIp?: string | null;
  userAgent?: string | null;
}

export type RiskVerdict =
  | { status: 'ok' }
  | { status: 'step_up'; confirmUrl: string; network: string; expiresAt: string };

/** Visão do pedido para a tela "Confirmar acesso" (dono logado). */
export interface ChallengeView {
  tokenName: string;
  tokenActive: boolean;
  network: string;
  ip: string;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  status: AccessChallengeRecord['status'] | 'expired';
}

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Acesso por risco para tokens fixos (smcp_): a primeira rede de uma credencial é
 * aprovada sozinha; uma rede nova pede que o dono confirme por um link no portal
 * (com login e 2FA) antes de liberar. Chamadas sem IP público (rede interna do
 * Docker, como o assistente do WhatsApp) não passam por aqui.
 */
@Injectable()
export class AccessRiskService {
  /** Link pendente por token+rede, para não gerar um link novo a cada chamada. */
  private readonly pendingLinks = new Map<string, { id: string; expiresAt: number }>();

  constructor(
    private readonly store: StoreService,
    private readonly audit: AuditService,
    private readonly tokens: TokensService,
  ) {}

  private baseUrl(): string {
    return String(process.env.PORTAL_PUBLIC_URL || 'https://snkia.aponta.cloud').replace(/\/+$/, '');
  }

  confirmUrl(id: string): string {
    return `${this.baseUrl()}/?confirmar_acesso=${encodeURIComponent(id)}`;
  }

  async evaluate({ token, clientIp, userAgent }: RiskInput, now = Date.now()): Promise<RiskVerdict> {
    if (token.purpose === 'whatsapp') return { status: 'ok' };
    const network = networkOf(clientIp);
    if (!network || isPrivateIp(clientIp)) return { status: 'ok' };
    const ua = userAgent ? String(userAgent).slice(0, 200) : null;
    const iso = new Date(now).toISOString();

    const outcome = await this.store.mutate<CredentialNetworkRecord, 'ok' | 'new' | 'first'>(NETWORKS, (rows) => {
      const mine = rows.filter((r) => r.tokenId === token.id);
      const idx = rows.findIndex((r) => r.tokenId === token.id && r.network === network);
      if (idx >= 0 && Date.parse(rows[idx].approvedUntil) > now) {
        const cur = rows[idx];
        if (now - Date.parse(cur.lastSeen) < TOUCH_EVERY_MS && cur.lastIp === clientIp) return { rows, result: 'ok' };
        const next = [...rows];
        next[idx] = { ...cur, lastSeen: iso, lastIp: String(clientIp), lastUserAgent: ua ?? cur.lastUserAgent };
        return { rows: next, result: 'ok' };
      }
      if (mine.length === 0) {
        const rec: CredentialNetworkRecord = {
          id: randomBytes(12).toString('hex'),
          tokenId: token.id,
          userId: token.userId,
          network,
          lastIp: String(clientIp),
          lastUserAgent: ua,
          firstSeen: iso,
          lastSeen: iso,
          approvedUntil: new Date(now + APPROVAL_DAYS * 86_400_000).toISOString(),
          approvedBy: 'auto',
        };
        return { rows: [...rows, rec], result: 'first' };
      }
      return { rows, result: 'new' };
    });

    if (outcome === 'first') {
      await this.log(token, 'access.network', 'ok', `primeira rede=${network} ip=${clientIp}`);
      return { status: 'ok' };
    }
    if (outcome === 'ok') return { status: 'ok' };
    return this.challenge(token, network, String(clientIp), ua, now);
  }

  /** Cria (ou repete, enquanto vale) o link de confirmação desta rede. */
  private async challenge(token: AgentTokenRecord, network: string, ip: string, ua: string | null, now: number): Promise<RiskVerdict> {
    const key = `${token.id}\0${network}`;
    const known = this.pendingLinks.get(key);
    if (known && known.expiresAt > now) {
      return { status: 'step_up', confirmUrl: this.confirmUrl(known.id), network, expiresAt: new Date(known.expiresAt).toISOString() };
    }
    const id = randomBytes(24).toString('base64url');
    const expiresAt = now + CHALLENGE_TTL_MS;
    const rec: AccessChallengeRecord = {
      idHash: sha(id),
      tokenId: token.id,
      userId: token.userId,
      network,
      ip,
      userAgent: ua,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      status: 'pending',
      decidedAt: null,
    };
    await this.store.mutate<AccessChallengeRecord, true>(CHALLENGES, (rows) => ({
      // guarda só o último dia de pedidos
      rows: [...rows.filter((r) => now - Date.parse(r.createdAt) < 86_400_000), rec],
      result: true,
    }));
    this.pendingLinks.set(key, { id, expiresAt });
    await this.log(token, 'access.step_up', 'denied', `rede nova=${network} ip=${ip}`);
    return { status: 'step_up', confirmUrl: this.confirmUrl(id), network, expiresAt: rec.expiresAt };
  }

  private async findChallenge(id: string, userId: string): Promise<AccessChallengeRecord> {
    const rows = await this.store.readAll<AccessChallengeRecord>(CHALLENGES);
    const rec = rows.find((r) => r.idHash === sha(String(id)));
    // de outro usuário = inexistente (não revela que o link existe)
    if (!rec || rec.userId !== userId) throw new NotFoundException('Link de confirmação inválido ou de outra conta.');
    return rec;
  }

  async view(id: string, userId: string, now = Date.now(), meus: Set<string> | null = null): Promise<ChallengeView> {
    const rec = await this.findChallenge(id, userId);
    const token = await this.tokens.findById(rec.tokenId);
    const expired = rec.status === 'pending' && Date.parse(rec.expiresAt) <= now;
    return {
      tokenName: token ? nomeDoToken(token, meus) : '(token removido)',
      tokenActive: !!token?.active,
      network: rec.network,
      ip: rec.ip,
      userAgent: rec.userAgent,
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      status: expired ? 'expired' : rec.status,
    };
  }

  private async decide(id: string, userId: string, status: 'approved' | 'blocked', now: number): Promise<AccessChallengeRecord> {
    const rec = await this.findChallenge(id, userId);
    if (rec.status !== 'pending') throw new NotFoundException('Este pedido já foi decidido.');
    if (Date.parse(rec.expiresAt) <= now) throw new NotFoundException('O link expirou. Use o agente de novo para gerar outro.');
    await this.store.mutate<AccessChallengeRecord, true>(CHALLENGES, (rows) => ({
      rows: rows.map((r) => (r.idHash === rec.idHash ? { ...r, status, decidedAt: new Date(now).toISOString() } : r)),
      result: true,
    }));
    this.pendingLinks.delete(`${rec.tokenId}\0${rec.network}`);
    return rec;
  }

  /** Dono aprova: a rede vale por 30 dias para este token. */
  async approve(id: string, userId: string, now = Date.now()): Promise<{ network: string; approvedUntil: string }> {
    const rec = await this.decide(id, userId, 'approved', now);
    const approvedUntil = new Date(now + APPROVAL_DAYS * 86_400_000).toISOString();
    const iso = new Date(now).toISOString();
    await this.store.mutate<CredentialNetworkRecord, true>(NETWORKS, (rows) => {
      const idx = rows.findIndex((r) => r.tokenId === rec.tokenId && r.network === rec.network);
      if (idx >= 0) {
        const next = [...rows];
        next[idx] = { ...rows[idx], approvedUntil, approvedBy: 'owner', lastSeen: iso, lastIp: rec.ip };
        return { rows: next, result: true };
      }
      const added: CredentialNetworkRecord = {
        id: randomBytes(12).toString('hex'),
        tokenId: rec.tokenId,
        userId: rec.userId,
        network: rec.network,
        lastIp: rec.ip,
        lastUserAgent: rec.userAgent,
        firstSeen: iso,
        lastSeen: iso,
        approvedUntil,
        approvedBy: 'owner',
      };
      return { rows: [...rows, added], result: true };
    });
    await this.audit
      .log({ actorUserId: userId, tokenId: rec.tokenId, clientId: null, action: 'access.approve', result: 'ok', detail: `rede=${rec.network} ip=${rec.ip}` })
      .catch(() => undefined);
    return { network: rec.network, approvedUntil };
  }

  /** Dono bloqueia: o token é revogado na hora. */
  async block(id: string, userId: string, now = Date.now()): Promise<{ revoked: true }> {
    const rec = await this.decide(id, userId, 'blocked', now);
    await this.tokens.revoke(userId, rec.tokenId).catch(() => undefined);
    await this.audit
      .log({ actorUserId: userId, tokenId: rec.tokenId, clientId: null, action: 'access.block', result: 'ok', detail: `rede=${rec.network} ip=${rec.ip} token revogado` })
      .catch(() => undefined);
    return { revoked: true };
  }

  /** Redes conhecidas de um token do usuário (tela Meus tokens). */
  async networksOf(tokenId: string, userId: string): Promise<CredentialNetworkRecord[]> {
    const rows = await this.store.readAll<CredentialNetworkRecord>(NETWORKS);
    return rows
      .filter((r) => r.tokenId === tokenId && r.userId === userId)
      .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  }

  /** Esquece uma rede: o próximo uso dela pede confirmação de novo (o registro fica, vencido). */
  async forgetNetwork(id: string, userId: string, now = Date.now()): Promise<void> {
    const changed = await this.store.mutate<CredentialNetworkRecord, boolean>(NETWORKS, (rows) => {
      const idx = rows.findIndex((r) => r.id === id && r.userId === userId);
      if (idx < 0) return { rows, result: false };
      const next = [...rows];
      next[idx] = { ...rows[idx], approvedUntil: new Date(now).toISOString() };
      return { rows: next, result: true };
    });
    if (!changed) throw new NotFoundException('rede não encontrada');
  }

  private async log(token: AgentTokenRecord, action: string, result: 'ok' | 'denied', detail: string) {
    await this.audit
      .log({ actorUserId: token.userId, tokenId: token.id, clientId: null, action, result, detail })
      .catch(() => undefined);
  }
}
