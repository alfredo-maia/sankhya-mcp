import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { TokensService } from '../tokens/tokens.service';
import { GrantsService } from '../grants/grants.service';
import { ClientsService } from '../clients/clients.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { LoginLimiter } from '../auth/login-limiter';
import { ErpCredentialsError, ErpLinksService } from '../erp-links/erp-links.service';
import { ClientPublic, waLoginDaysOf } from '../clients/client.types';
import { canonPhone, normalizePhone } from '../users/phone';
import { UserRecord } from '../users/user.types';
import { WhatsappGatewayClient } from '../whatsapp/whatsapp-gateway.client';
import { WhatsappLinkRecord, maskPhone } from '../whatsapp/whatsapp.types';
import {
  NUMBER_INSTANCE_PREFIX,
  SenderAnswer,
  WA_LOGIN_LINKS,
  WA_NUMBERS,
  WA_PERSONAL_LINKS,
  WA_SESSIONS,
  WaLoginLinkRecord,
  WaNumberRecord,
  WaSessionRecord,
} from './wa-login.types';

/** O link de login vale 1 h e uma vez só. */
export const LINK_TTL_MS = 60 * 60_000;
/** Falhas de senha que matam o link (a pessoa pede outro no WhatsApp). */
export const LINK_MAX_FAILS = 5;

const GONE = 'Este link não vale mais. Mande uma mensagem no WhatsApp para receber um novo.';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface PublicCompany {
  id: string;
  nome: string;
  environment: string;
  /** Endereço do Sankhya onde a pessoa entra (host:porta), para ela saber em que ambiente está. */
  sankhya: string | null;
  primaryColor: string | null;
  logoDataUrl: string | null;
}

/** host:porta do endereço do Sankhya; sem usuário, senha, caminho ou consulta. */
export function sankhyaHost(baseUrl: string | null | undefined): string | null {
  try {
    const u = new URL(String(baseUrl ?? ''));
    return /^https?:$/.test(u.protocol) && u.host ? u.host : null;
  } catch {
    return null;
  }
}

/**
 * Login pelo WhatsApp (spec 0002). O número da empresa atende quem tem o telefone cadastrado num
 * usuário com "Permite WhatsApp" e concessão na empresa. Quem ainda não entrou (ou cujo login
 * venceu) recebe um link de uso único para a página com a marca da empresa, onde confirma o
 * usuário do Sankhya. O login vale `loginValidityDays` (padrão 7) e depois pede de novo.
 */
@Injectable()
export class WaLoginService {
  /** Relógio (trocado nos testes). */
  now: () => number = () => Date.now();
  /** Links ainda válidos por pessoa+instância, para não gerar um por mensagem (o id em claro só vive aqui). */
  private readonly pending = new Map<string, { id: string; expiresAt: number; key: string }>();
  /** Um POST por link de cada vez (evita duas sessões com o mesmo link). */
  private readonly inFlight = new Set<string>();
  private readonly perIp = new LoginLimiter(Number(process.env.PORTAL_WA_LOGIN_IP_MAX_FAILS || 20), 15 * 60_000);

  constructor(
    private readonly store: StoreService,
    private readonly vault: VaultService,
    private readonly tokens: TokensService,
    private readonly grants: GrantsService,
    private readonly clients: ClientsService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly erpLinks: ErpLinksService,
    private readonly gateway: WhatsappGatewayClient,
  ) {}

  private baseUrl(): string {
    return String(process.env.PORTAL_PUBLIC_URL || 'https://snkia.aponta.cloud').replace(/\/+$/, '');
  }

  private iso(ms = this.now()): string {
    return new Date(ms).toISOString();
  }

  // ─── números das empresas ───

  static instanceFor(phone: string): string | null {
    const canon = canonPhone(phone);
    return canon ? `${NUMBER_INSTANCE_PREFIX}${canon}` : null;
  }

  /** Empresas atendidas por um número (cadastro da empresa), ativas e com o assistente ligado. */
  private servedBy(all: ClientPublic[], canon: string): ClientPublic[] {
    return all.filter(
      (c) => c.active && c.features?.whatsapp?.enabled && c.whatsappNumber && canonPhone(c.whatsappNumber) === canon,
    );
  }

  /** Números de empresa para o serviço do WhatsApp (instância + empresas atendidas). */
  async numbers(): Promise<{ instance: string; phone: string; empresas: { clientId: string; nome: string }[] }[]> {
    const all = await this.clients.list();
    const byCanon = new Map<string, { phone: string; empresas: { clientId: string; nome: string }[] }>();
    for (const c of all) {
      if (!c.active || !c.features?.whatsapp?.enabled || !c.whatsappNumber) continue;
      const canon = canonPhone(c.whatsappNumber);
      if (!canon) continue;
      const cur = byCanon.get(canon) ?? { phone: c.whatsappNumber, empresas: [] };
      cur.empresas.push({ clientId: c.id, nome: `${c.name} (${c.environment})` });
      byCanon.set(canon, cur);
    }
    return [...byCanon.entries()].map(([canon, v]) => ({ instance: `${NUMBER_INSTANCE_PREFIX}${canon}`, ...v }));
  }

  /** Estado do número da empresa (para a tela de Integrações). */
  async numberStatus(clientId: string, ve: (clientId: string) => boolean = () => true) {
    const all = await this.clients.list();
    const c = all.find((x) => x.id === clientId);
    if (!c) throw new NotFoundException('cliente não encontrado');
    if (!c.whatsappNumber) return { phone: null, status: null, connectedAt: null, sharedWith: [] };
    const canon = canonPhone(c.whatsappNumber)!;
    const rec = (await this.store.readAll<WaNumberRecord>(WA_NUMBERS)).find((r) => r.phone === canon);
    const sharedWith = all
      .filter((x) => x.id !== c.id && ve(x.id) && x.whatsappNumber && canonPhone(x.whatsappNumber) === canon)
      .map((x) => `${x.name} (${x.environment})`);
    return {
      phone: c.whatsappNumber,
      status: rec?.status ?? null,
      connectedAt: rec?.connectedAt ?? null,
      sharedWith,
    };
  }

  /** Pede ao serviço o código de pareamento do número da empresa. */
  async pairNumber(clientId: string, actorId: string) {
    const c = await this.clients.findRecord(clientId);
    if (!c) throw new NotFoundException('cliente não encontrado');
    const phone = normalizePhone(c.whatsappNumber);
    if (!phone) throw new BadRequestException('Cadastre antes o número de WhatsApp da empresa.');
    const canon = canonPhone(phone)!;
    const instance = `${NUMBER_INSTANCE_PREFIX}${canon}`;
    await this.store.mutate<WaNumberRecord, true>(WA_NUMBERS, (rows) => {
      const prev = rows.find((r) => r.phone === canon);
      const rec: WaNumberRecord = {
        phone: canon,
        instance,
        status: prev?.status === 'connected' ? 'connected' : 'pending',
        connectedAt: prev?.connectedAt ?? null,
        updatedAt: this.iso(),
      };
      return { rows: [...rows.filter((r) => r.phone !== canon), rec], result: true };
    });
    await this.audit.log({ actorUserId: actorId, tokenId: null, clientId, action: 'whatsapp.number.pair',
      result: 'ok', detail: maskPhone(phone) });
    return this.gateway.pair(instance, phone);
  }

  async numberQr(clientId: string) {
    const c = await this.clients.findRecord(clientId);
    const instance = c?.whatsappNumber ? WaLoginService.instanceFor(c.whatsappNumber) : null;
    if (!instance) throw new BadRequestException('Cadastre antes o número de WhatsApp da empresa.');
    return this.gateway.qr(instance);
  }

  // ─── quem está falando (serviço do WhatsApp) ───

  /**
   * Decide o que fazer com a mensagem que chegou numa instância: ignorar (não é ninguém de uma
   * empresa atendida), mandar o link de login, ou responder com o token da sessão.
   */
  async sender(input: { instance: string; phone: string; switchCompany?: boolean }): Promise<SenderAnswer> {
    const who = await this.who(input);
    if ('ignore' in who) return { state: 'ignore', reason: who.ignore };
    const { mode, user, eligible, personal } = who;
    if (!input.switchCompany) {
      const ok = await this.activeSession(mode, user.id, eligible, personal);
      if (ok) return { ...ok, ownerName: user.name };
    }
    const url = this.linkUrl(await this.issueLink(user.id, input.instance, mode, eligible.map((c) => c.id)));
    return { state: 'login', url, empresas: eligible.map((c) => c.branding?.displayName || c.name), minutes: LINK_TTL_MS / 60_000 };
  }

  /**
   * Quem está sendo atendido agora nesta instância (mesmas regras do `sender`), sem efeito
   * colateral: nunca emite link. null = ninguém com sessão válida. Usado pela memória do
   * WhatsApp para montar o escopo só a partir do que o portal confirmou.
   */
  async speaker(input: { instance: string; phone: string }): Promise<{ userId: string; clientId: string } | null> {
    const who = await this.who(input);
    if ('ignore' in who) return null;
    const ok = await this.activeSession(who.mode, who.user.id, who.eligible, who.personal);
    return ok ? { userId: who.user.id, clientId: ok.clientId } : null;
  }

  private async who(input: { instance: string; phone: string }): Promise<
    | { ignore: string }
    | { mode: 'company' | 'personal'; user: UserRecord; eligible: ClientPublic[]; personal?: WhatsappLinkRecord }
  > {
    const canon = canonPhone(input.phone);
    if (!canon) return { ignore: 'telefone-invalido' };
    const all = await this.clients.list();

    let mode: 'company' | 'personal';
    let userId: string;
    let served: ClientPublic[];
    let personal: WhatsappLinkRecord | undefined;
    if (input.instance.startsWith(NUMBER_INSTANCE_PREFIX)) {
      mode = 'company';
      served = this.servedBy(all, input.instance.slice(NUMBER_INSTANCE_PREFIX.length));
      if (served.length === 0) return { ignore: 'numero-sem-empresa' };
      const user = await this.users.findByPhone(canon);
      if (!user || !user.active) return { ignore: 'desconhecido' };
      if (!user.whatsappAllowed) return { ignore: 'sem-permite-whatsapp' };
      userId = user.id;
    } else {
      mode = 'personal';
      personal = (await this.store.readAll<WhatsappLinkRecord>(WA_PERSONAL_LINKS)).find((r) => r.instance === input.instance);
      if (!personal || canonPhone(personal.phone) !== canon) return { ignore: 'nao-e-o-dono' };
      const ids = new Set(personal.clientIds);
      served = all.filter((c) => ids.has(c.id) && c.active && c.features?.whatsapp?.enabled);
      userId = personal.userId;
    }

    const user = await this.users.findById(userId);
    if (!user || !user.active) return { ignore: 'usuario-inativo' };
    const granted = user.role === 'admin' ? null : new Set((await this.grants.listByUser(userId)).map((g) => g.clientId));
    const eligible = served.filter((c) => !granted || granted.has(c.id));
    if (eligible.length === 0) return { ignore: 'sem-concessao' };
    return { mode, user, eligible, personal };
  }

  /** Login confirmado e ainda no prazo da empresa? */
  private async loginValid(userId: string, c: ClientPublic): Promise<{ nomeUsu: string; until: number } | null> {
    const link = await this.erpLinks.linkOf(userId, c.id);
    if (!link) return null;
    const until = Date.parse(link.verifiedAt) + waLoginDaysOf(c.features) * 86_400_000;
    return until > this.now() ? { nomeUsu: link.nomeUsu, until } : null;
  }

  private async activeSession(
    mode: 'company' | 'personal',
    userId: string,
    eligible: ClientPublic[],
    personal?: WhatsappLinkRecord,
  ): Promise<Omit<Extract<SenderAnswer, { state: 'ok' }>, 'ownerName'> | null> {
    if (mode === 'company') {
      const s = (await this.store.readAll<WaSessionRecord>(WA_SESSIONS)).find((x) => x.userId === userId);
      const c = s && eligible.find((x) => x.id === s.clientId);
      if (!s || !c || Date.parse(s.expiresAt) <= this.now()) return null;
      const valid = await this.loginValid(userId, c);
      if (!valid) return null;
      return {
        state: 'ok',
        token: this.vault.decrypt(s.tokenEnc),
        clientId: c.id,
        empresa: `${c.name} (${c.environment})`,
        nomeUsu: valid.nomeUsu,
        maxPerDay: c.features?.whatsapp?.maxPerDay ?? null,
        memoria: c.features?.whatsapp?.memoria === true,
        graficos: c.features?.whatsapp?.graficos === true,
        glossario: c.glossario ?? [],
        expiresAt: s.expiresAt,
      };
    }
    // pessoal: o token é o do vínculo; exige login confirmado e no prazo em alguma das empresas
    for (const c of eligible) {
      const valid = await this.loginValid(userId, c);
      if (!valid) continue;
      const limits = eligible.map((x) => x.features?.whatsapp?.maxPerDay).filter((n): n is number => typeof n === 'number');
      return {
        state: 'ok',
        token: this.vault.decrypt(personal!.tokenEnc),
        clientId: c.id,
        empresa: eligible.map((x) => `${x.name} (${x.environment})`).join(', '),
        nomeUsu: valid.nomeUsu,
        maxPerDay: limits.length ? Math.min(...limits) : null,
        memoria: c.features?.whatsapp?.memoria === true,
        graficos: c.features?.whatsapp?.graficos === true,
        glossario: c.glossario ?? [],
        expiresAt: this.iso(valid.until),
      };
    }
    return null;
  }

  private linkUrl(id: string): string {
    return `${this.baseUrl()}/?entrar=${encodeURIComponent(id)}`;
  }

  /** Link novo (ou o ainda válido da mesma pessoa, para as mesmas empresas). */
  private async issueLink(userId: string, instance: string, mode: 'company' | 'personal' | 'portal', clientIds: string[]): Promise<string> {
    const now = this.now();
    const pkey = `${userId}|${instance}`;
    const key = [...clientIds].sort().join(',');
    const cached = this.pending.get(pkey);
    if (cached && cached.key === key && cached.expiresAt - now > 5 * 60_000) {
      const rec = (await this.store.readAll<WaLoginLinkRecord>(WA_LOGIN_LINKS)).find((r) => r.idHash === sha(cached.id));
      if (rec && !rec.usedAt && rec.fails < LINK_MAX_FAILS) return cached.id;
    }
    const id = randomBytes(24).toString('base64url');
    const rec: WaLoginLinkRecord = {
      idHash: sha(id),
      userId,
      instance,
      mode,
      clientIds,
      createdAt: this.iso(now),
      expiresAt: this.iso(now + LINK_TTL_MS),
      usedAt: null,
      fails: 0,
    };
    await this.store.mutate<WaLoginLinkRecord, true>(WA_LOGIN_LINKS, (rows) => ({
      // poda: some o que venceu há mais de 1 dia
      rows: [...rows.filter((r) => Date.parse(r.expiresAt) > now - 86_400_000), rec],
      result: true,
    }));
    this.pending.set(pkey, { id, expiresAt: now + LINK_TTL_MS, key });
    return id;
  }

  // ─── página pública do link ───

  private async findLink(id: string): Promise<WaLoginLinkRecord> {
    if (typeof id !== 'string' || id.length < 20 || id.length > 64) throw new NotFoundException(GONE);
    const rec = (await this.store.readAll<WaLoginLinkRecord>(WA_LOGIN_LINKS)).find((r) => r.idHash === sha(id));
    if (!rec || rec.usedAt || rec.fails >= LINK_MAX_FAILS || Date.parse(rec.expiresAt) <= this.now()) {
      throw new NotFoundException(GONE);
    }
    return rec;
  }

  /** Empresas do link que a pessoa ainda pode usar (ativa, concessão; no WhatsApp, assistente ligado). */
  private async companiesOf(rec: WaLoginLinkRecord): Promise<ClientPublic[]> {
    const user = await this.users.findById(rec.userId);
    if (!user || !user.active || (rec.mode === 'company' && !user.whatsappAllowed)) return [];
    const ids = new Set(rec.clientIds);
    return (await this.grantedCompanies(user)).filter(
      (c) => ids.has(c.id) && (rec.mode === 'portal' || c.features?.whatsapp?.enabled),
    );
  }

  /** Empresas ativas com concessão para a pessoa (admin: todas as ativas). */
  private async grantedCompanies(user: { id: string; role: string }): Promise<ClientPublic[]> {
    const granted = user.role === 'admin' ? null : new Set((await this.grants.listByUser(user.id)).map((g) => g.clientId));
    return (await this.clients.list()).filter((c) => c.active && (!granted || granted.has(c.id)));
  }

  // ─── confirmação pelo portal (MCP normal) ───

  /** Empresas da pessoa: as que já têm o usuário do Sankhya confirmado e as pendentes. */
  async portalStatus(actor: { sub: string; role: string }): Promise<{
    pendentes: { id: string; nome: string }[];
    confirmadas: { id: string; nome: string; codUsu: number; nomeUsu: string }[];
  }> {
    const user = await this.users.findById(actor.sub);
    if (!user || !user.active) return { pendentes: [], confirmadas: [] };
    const pendentes: { id: string; nome: string }[] = [];
    const confirmadas: { id: string; nome: string; codUsu: number; nomeUsu: string }[] = [];
    for (const c of await this.grantedCompanies(user)) {
      // só API Gateway: não há login do Sankhya para confirmar; vale o usuário de integração
      if (c.apiType === 'gateway') continue;
      const nome = c.branding?.displayName || c.name;
      const link = await this.erpLinks.linkOf(user.id, c.id);
      if (link) confirmadas.push({ id: c.id, nome, codUsu: link.codUsu, nomeUsu: link.nomeUsu });
      else pendentes.push({ id: c.id, nome });
    }
    return { pendentes, confirmadas };
  }

  /** Link de uso único (1 h) para a página com a marca da empresa; só para empresas da pessoa. */
  async portalLink(actor: { sub: string; role: string }, clientIds?: string[]): Promise<{ entrar: string }> {
    const user = await this.users.findById(actor.sub);
    if (!user || !user.active) throw new NotFoundException(GONE);
    const mine = (await this.grantedCompanies(user)).filter((c) => c.apiType !== 'gateway');
    const ids = clientIds?.length ? mine.filter((c) => clientIds.includes(c.id)).map((c) => c.id) : mine.map((c) => c.id);
    if (!ids.length) throw new BadRequestException('Nenhuma empresa disponível para confirmar.');
    return { entrar: await this.issueLink(user.id, 'portal', 'portal', ids) };
  }

  /** Endereço completo do link de confirmação (o MCP devolve na recusa por falta de vínculo). */
  async portalLinkUrl(actor: { sub: string; role: string }, clientId: string): Promise<string> {
    const { entrar } = await this.portalLink(actor, [clientId]);
    return this.linkUrl(entrar);
  }

  async view(id: string): Promise<{ empresas: PublicCompany[]; pessoa: string; telefone: string | null; modo: WaLoginLinkRecord['mode'] }> {
    const rec = await this.findLink(id);
    const companies = await this.companiesOf(rec);
    if (companies.length === 0) throw new NotFoundException(GONE);
    const user = await this.users.findById(rec.userId);
    return {
      empresas: companies.map((c) => ({
        id: c.id,
        nome: c.branding?.displayName || c.name,
        environment: c.environment,
        sankhya: sankhyaHost(c.baseUrl),
        primaryColor: c.branding?.primaryColor ?? null,
        logoDataUrl: c.branding?.logoDataUrl ?? null,
      })),
      pessoa: String(user?.name ?? '').split(/\s+/)[0] ?? '',
      telefone: user?.phone ? maskPhone(user.phone) : null,
      modo: rec.mode,
    };
  }

  /** A pessoa confirma o usuário do Sankhya pela página do link. */
  async login(
    id: string,
    input: { clientId: string; login: string; password: string },
    ip: string | null,
  ): Promise<{ empresa: string; nomeUsu: string; codUsu: number; expiresAt: string | null; modo: WaLoginLinkRecord['mode'] }> {
    const ipKey = `ip:${ip ?? '?'}`;
    this.perIp.check([ipKey]);
    const rec = await this.findLink(id);
    if (this.inFlight.has(rec.idHash)) throw new ConflictException('Já estamos conferindo. Aguarde um instante.');
    this.inFlight.add(rec.idHash);
    try {
      const companies = await this.companiesOf(rec);
      const company = companies.find((c) => c.id === input.clientId);
      if (!company) throw new BadRequestException('Escolha uma das empresas deste link.');
      const user = (await this.users.findById(rec.userId))!;

      let bound;
      try {
        bound = await this.erpLinks.link({ sub: user.id, role: user.role }, input, { whatsapp: rec.mode !== 'portal' });
      } catch (e) {
        if (e instanceof ErpCredentialsError) {
          this.perIp.fail([ipKey]);
          await this.bumpFails(rec.idHash);
        }
        throw e;
      }

      const days = waLoginDaysOf(company.features);
      const nowMs = this.now();
      const expiresAt = this.iso(nowMs + days * 86_400_000);
      // consome o link antes de criar a sessão: se outro já consumiu, para aqui
      const consumed = await this.store.mutate<WaLoginLinkRecord, boolean>(WA_LOGIN_LINKS, (rows) => {
        const idx = rows.findIndex((r) => r.idHash === rec.idHash && !r.usedAt);
        if (idx < 0) return { rows, result: false };
        const copy = [...rows];
        copy[idx] = { ...rows[idx], usedAt: this.iso(nowMs) };
        return { rows: copy, result: true };
      });
      if (!consumed) throw new NotFoundException(GONE);
      this.pending.delete(`${rec.userId}|${rec.instance}`);

      if (rec.mode === 'company') {
        const prev = (await this.store.readAll<WaSessionRecord>(WA_SESSIONS)).find((s) => s.userId === user.id);
        if (prev) await this.tokens.revoke(user.id, prev.tokenId).catch(() => undefined);
        const created = await this.tokens.create({
          userId: user.id,
          name: `WhatsApp da empresa · ${company.name}`,
          clientIds: [company.id],
          maxAccess: 'read',
          expiresInDays: days,
          purpose: 'whatsapp',
        });
        const session: WaSessionRecord = {
          userId: user.id,
          clientId: company.id,
          tokenId: created.token.id,
          tokenEnc: this.vault.encrypt(created.plaintext),
          createdAt: this.iso(nowMs),
          expiresAt: created.token.expiresAt ?? expiresAt,
        };
        await this.store.mutate<WaSessionRecord, true>(WA_SESSIONS, (rows) => ({
          rows: [...rows.filter((s) => s.userId !== user.id), session],
          result: true,
        }));
      }
      this.perIp.reset(ipKey);
      const portal = rec.mode === 'portal';
      await this.audit.log({ actorUserId: user.id, tokenId: null, clientId: company.id, action: portal ? 'sankhya.login' : 'whatsapp.login',
        result: 'ok', detail: portal ? `portal codUsu=${bound.link!.codUsu}` : `${rec.mode} codUsu=${bound.link!.codUsu} validade=${days}d` });
      return { empresa: company.branding?.displayName || company.name, nomeUsu: bound.link!.nomeUsu, codUsu: bound.link!.codUsu,
        expiresAt: portal ? null : expiresAt, modo: rec.mode };
    } finally {
      this.inFlight.delete(rec.idHash);
    }
  }

  private async bumpFails(idHash: string): Promise<void> {
    await this.store.mutate<WaLoginLinkRecord, true>(WA_LOGIN_LINKS, (rows) => ({
      rows: rows.map((r) => (r.idHash === idHash ? { ...r, fails: r.fails + 1 } : r)),
      result: true,
    }));
  }

  /** Para o resolve: token de sessão do número da empresa exige "Permite WhatsApp" ainda ligado. */
  async isCompanySessionToken(tokenId: string): Promise<boolean> {
    return (await this.store.readAll<WaSessionRecord>(WA_SESSIONS)).some((s) => s.tokenId === tokenId);
  }
}

