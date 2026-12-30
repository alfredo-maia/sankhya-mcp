import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { TokensService } from '../tokens/tokens.service';
import { GrantsService } from '../grants/grants.service';
import { ClientsService } from '../clients/clients.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { WhatsappGatewayClient } from './whatsapp-gateway.client';
import {
  WhatsappEligibleClient,
  WhatsappLinkPublic,
  WhatsappLinkRecord,
  WhatsappServiceLink,
  WhatsappStatus,
  maskPhone,
  normalizePhone,
  toLinkPublic,
} from './whatsapp.types';

const LINKS = 'whatsapp_links';

export interface Actor {
  sub: string;
  role: string;
}

export interface MyWhatsapp {
  link: WhatsappLinkPublic | null;
  eligibleClients: WhatsappEligibleClient[];
}

/**
 * Vínculo usuário ↔ WhatsApp. O portal é a fonte de verdade: guarda o número,
 * as empresas e o token só leitura (cifrado). O serviço `whatsapp` lê os vínculos
 * pela API interna e é o único que fala com o Evolution.
 */
@Injectable()
export class WhatsappService {
  private purposeMigrated = false;

  constructor(
    private readonly store: StoreService,
    private readonly vault: VaultService,
    private readonly tokens: TokensService,
    private readonly grants: GrantsService,
    private readonly clients: ClientsService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly gateway: WhatsappGatewayClient,
  ) {}

  private async findByUser(userId: string): Promise<WhatsappLinkRecord | undefined> {
    return (await this.store.readAll<WhatsappLinkRecord>(LINKS)).find((r) => r.userId === userId);
  }

  private async save(rec: WhatsappLinkRecord): Promise<void> {
    await this.store.mutate<WhatsappLinkRecord, true>(LINKS, (rows) => ({
      rows: [...rows.filter((r) => r.userId !== rec.userId), rec],
      result: true,
    }));
  }

  private async drop(userId: string): Promise<void> {
    await this.store.mutate<WhatsappLinkRecord, true>(LINKS, (rows) => ({
      rows: rows.filter((r) => r.userId !== userId),
      result: true,
    }));
  }

  /** Empresas concedidas ao usuário (admin: todas) com o recurso liberado e ativas. */
  async eligibleClients(actor: Actor): Promise<WhatsappEligibleClient[]> {
    const all = await this.clients.list();
    const granted =
      actor.role === 'admin'
        ? null
        : new Set((await this.grants.listByUser(actor.sub)).map((g) => g.clientId));
    return all
      .filter((c) => c.active && c.features?.whatsapp?.enabled && (!granted || granted.has(c.id)))
      .map((c) => ({ id: c.id, name: c.name, environment: c.environment }));
  }

  async mine(actor: Actor): Promise<MyWhatsapp> {
    const [rec, eligibleClients] = await Promise.all([this.findByUser(actor.sub), this.eligibleClients(actor)]);
    return { link: rec ? toLinkPublic(rec) : null, eligibleClients };
  }

  /**
   * Cria (ou refaz) o vínculo: valida número e empresas, cria o token só leitura,
   * guarda cifrado e pede ao serviço um código de pareamento.
   */
  async link(
    actor: Actor,
    input: { phone: string; clientIds: string[] },
  ): Promise<{ link: WhatsappLinkPublic; pairingCode: string | null; qr: string | null }> {
    const phone = normalizePhone(input.phone);
    if (!phone) throw new BadRequestException('Número inválido. Informe DDD e número, ex.: (11) 91234-5678.');
    const ids = [...new Set(input.clientIds ?? [])];
    if (ids.length === 0) throw new BadRequestException('Escolha ao menos uma empresa.');
    const eligible = new Set((await this.eligibleClients(actor)).map((c) => c.id));
    const notAllowed = ids.filter((id) => !eligible.has(id));
    if (notAllowed.length > 0) {
      throw new ForbiddenException('Empresa sem acesso ou sem o assistente no WhatsApp liberado.');
    }
    const others = await this.store.readAll<WhatsappLinkRecord>(LINKS);
    if (others.some((r) => r.phone === phone && r.userId !== actor.sub)) {
      throw new ConflictException('Este número já está vinculado a outro usuário do portal.');
    }

    // refazer o vínculo: desfaz o anterior (token revogado; instância reaproveitada se for o mesmo número)
    const prev = await this.findByUser(actor.sub);
    if (prev) await this.tokens.revoke(actor.sub, prev.tokenId).catch(() => undefined);

    const created = await this.tokens.create({
      userId: actor.sub,
      name: `WhatsApp · ${maskPhone(phone)}`,
      clientIds: ids,
      maxAccess: 'read',
      expiresInDays: null,
      purpose: 'whatsapp',
    });
    const now = new Date().toISOString();
    const instance = prev && prev.phone === phone ? prev.instance : `snkia-${randomBytes(6).toString('hex')}`;
    if (prev && prev.instance !== instance) await this.gateway.unpair(prev.instance).catch(() => undefined);
    const rec: WhatsappLinkRecord = {
      userId: actor.sub,
      clientIds: ids,
      phone,
      instance,
      tokenId: created.token.id,
      tokenEnc: this.vault.encrypt(created.plaintext),
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      connectedAt: null,
      lastMessageAt: null,
    };
    await this.save(rec);
    await this.audit.log({ actorUserId: actor.sub, tokenId: rec.tokenId, clientId: ids[0] ?? null,
      action: 'whatsapp.link', result: 'ok', detail: `${maskPhone(phone)} · ${ids.length} empresa(s)` });
    const code = await this.gateway.pair(instance, phone);
    return { link: toLinkPublic(rec), pairingCode: code.pairingCode, qr: code.qr };
  }

  /** Novo código de pareamento para o vínculo pendente/caído. */
  async newCode(actor: Actor): Promise<{ pairingCode: string | null; qr: string | null }> {
    const rec = await this.findByUser(actor.sub);
    if (!rec) throw new NotFoundException('Nenhum WhatsApp vinculado.');
    return this.gateway.pair(rec.instance, rec.phone);
  }

  /** QR atual do vínculo pendente (a tela renova a cada ~15 s). */
  async currentQr(actor: Actor): Promise<{ qr: string | null; connected: boolean }> {
    const rec = await this.findByUser(actor.sub);
    if (!rec) throw new NotFoundException('Nenhum WhatsApp vinculado.');
    return this.gateway.qr(rec.instance);
  }

  async unlink(actor: Actor): Promise<void> {
    const rec = await this.findByUser(actor.sub);
    if (!rec) return;
    await this.gateway.unpair(rec.instance).catch(() => undefined);
    await this.tokens.revoke(actor.sub, rec.tokenId).catch(() => undefined);
    await this.drop(actor.sub);
    await this.audit.log({ actorUserId: actor.sub, tokenId: rec.tokenId, clientId: rec.clientIds[0] ?? null,
      action: 'whatsapp.unlink', result: 'ok', detail: maskPhone(rec.phone) });
  }

  // ─── API interna (serviço `whatsapp`) ───

  /** Vínculos ativos com o token em claro (só para o serviço, via X-Internal-Key). */
  async serviceLinks(): Promise<WhatsappServiceLink[]> {
    const [rows, clients] = await Promise.all([this.store.readAll<WhatsappLinkRecord>(LINKS), this.clients.list()]);
    const byId = new Map(clients.map((c) => [c.id, c]));
    // migração: tokens de vínculos criados antes da marcação passam a ser do WhatsApp
    // (tabelas protegidas). Idempotente; roda uma vez por processo.
    if (!this.purposeMigrated) {
      await this.tokens.markPurpose(rows.map((r) => r.tokenId), 'whatsapp');
      this.purposeMigrated = true;
    }
    const out: WhatsappServiceLink[] = [];
    for (const r of rows) {
      const user = await this.users.findById(r.userId);
      const active = r.clientIds.map((id) => byId.get(id)).filter((c) => c && c.active && c.features?.whatsapp?.enabled && (!c.especial || user?.role === 'admin'));
      if (!user || !user.active || active.length === 0) continue; // usuário inativo ou recurso desligado: não atende
      const limits = active.map((c) => c!.features?.whatsapp?.maxPerDay).filter((n): n is number => typeof n === 'number');
      out.push({
        instance: r.instance,
        ownerNumber: r.phone,
        ownerName: user.name,
        empresa: active.map((c) => `${c!.name} (${c!.environment})`).join(', '),
        clientId: active.length === 1 ? active[0]!.id : null,
        token: this.vault.decrypt(r.tokenEnc),
        maxPerDay: limits.length ? Math.min(...limits) : null,
      });
    }
    return out;
  }

  /** O serviço avisa mudança de conexão (open/close) e última mensagem. */
  async reportStatus(instance: string, patch: { status?: WhatsappStatus; messageAt?: boolean }): Promise<{ ok: boolean }> {
    if (instance.startsWith('snkia-n-')) return this.reportNumberStatus(instance, patch.status);
    const ok = await this.store.mutate<WhatsappLinkRecord, boolean>(LINKS, (rows) => {
      const idx = rows.findIndex((r) => r.instance === instance);
      if (idx < 0) return { rows, result: false };
      const now = new Date().toISOString();
      const cur = rows[idx];
      const next: WhatsappLinkRecord = { ...cur, updatedAt: now };
      if (patch.status) {
        next.status = patch.status;
        if (patch.status === 'connected' && cur.status !== 'connected') next.connectedAt = now;
      }
      if (patch.messageAt) next.lastMessageAt = now;
      const copy = [...rows];
      copy[idx] = next;
      return { rows: copy, result: true };
    });
    return { ok };
  }

  /** Número de empresa (wa_numbers): só o estado da conexão. */
  private async reportNumberStatus(instance: string, status?: WhatsappStatus): Promise<{ ok: boolean }> {
    const ok = await this.store.mutate<{ instance: string; status: string; connectedAt: string | null; updatedAt: string }, boolean>(
      'wa_numbers',
      (rows) => {
        const idx = rows.findIndex((r) => r.instance === instance);
        if (idx < 0 || !status) return { rows, result: idx >= 0 };
        const now = new Date().toISOString();
        const cur = rows[idx];
        const copy = [...rows];
        copy[idx] = { ...cur, status, updatedAt: now, connectedAt: status === 'connected' && cur.status !== 'connected' ? now : cur.connectedAt };
        return { rows: copy, result: true };
      },
    );
    return { ok };
  }
}
