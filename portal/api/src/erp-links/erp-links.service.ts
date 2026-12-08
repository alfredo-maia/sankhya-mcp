import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { AuditService } from '../audit/audit.service';
import { LoginLimiter } from '../auth/login-limiter';
import { ErpPost, defaultPost, verifyErpUser } from './erp-verify';

export const ERP_LINKS = 'erp_links';
/** Token de injeção do transporte HTTP com o ERP (trocado nos testes). */
export const ERP_POST = 'ERP_POST';

/** Vínculo portal ↔ usuário do Sankhya, por empresa. Sem senha: só o código e o nome. */
export interface ErpLinkRecord {
  userId: string;
  clientId: string;
  codUsu: number;
  nomeUsu: string;
  verifiedAt: string;
}

export interface ErpLinkCompany {
  id: string;
  name: string;
  environment: string;
  link: { codUsu: number; nomeUsu: string; verifiedAt: string } | null;
}

export interface Actor {
  sub: string;
  role: string;
}

/**
 * Só login recusado pelo Sankhya conta para o limite (é o que pode bloquear a conta no ERP e o que
 * um adivinhador de senha produz). Login malformado nem chega ao ERP; rede e configuração não contam.
 */
const COUNTS_AS_FAIL = new Set(['credenciais']);

/** Login recusado pelo Sankhya (senha ou usuário errados): é o que conta como tentativa falha. */
/** CODUSU do SUP no Sankhya. */
const SUP = 0;

export class ErpCredentialsError extends BadRequestException {}

/**
 * O usuário prova, com login e senha do Sankhya, qual é o seu usuário no ERP; o portal guarda só
 * o CODUSU. A prova é feita pela página do link enviado no WhatsApp (módulo wa-login). É a base para o assistente mostrar apenas o que esse usuário pode ver no Sankhya.
 * Vale para as empresas em que o assistente no WhatsApp está liberado e concedido ao usuário.
 */
@Injectable()
export class ErpLinksService {
  // poucas tentativas: senha errada repetida pode bloquear o usuário no próprio Sankhya
  private readonly perCompany = new LoginLimiter(
    Number(process.env.PORTAL_ERP_LINK_MAX_FAILS || 3),
    15 * 60_000,
  );
  private readonly perUser = new LoginLimiter(5, 15 * 60_000);

  constructor(
    private readonly store: StoreService,
    private readonly clients: ClientsService,
    private readonly grants: GrantsService,
    private readonly audit: AuditService,
    @Optional() @Inject(ERP_POST) post?: ErpPost,
  ) {
    this.post = post ?? defaultPost;
  }

  private readonly post: ErpPost;

  /** Empresas em que a pessoa pode confirmar o usuário do Sankhya (WhatsApp: só com o assistente ligado). */
  async eligible(actor: Actor, opts: { whatsapp?: boolean } = {}): Promise<{ id: string; name: string; environment: string }[]> {
    const whatsapp = opts.whatsapp ?? true;
    const all = await this.clients.list();
    const granted =
      actor.role === 'admin' ? null : new Set((await this.grants.listByUser(actor.sub)).map((g) => g.clientId));
    return all
      .filter((c) => c.active && (!whatsapp || c.features?.whatsapp?.enabled) && (!granted || granted.has(c.id)))
      .map((c) => ({ id: c.id, name: c.name, environment: c.environment }));
  }

  async mine(actor: Actor): Promise<ErpLinkCompany[]> {
    const [companies, rows] = await Promise.all([this.eligible(actor), this.store.readAll<ErpLinkRecord>(ERP_LINKS)]);
    const mine = new Map(rows.filter((r) => r.userId === actor.sub).map((r) => [r.clientId, r]));
    return companies.map((c) => {
      const r = mine.get(c.id);
      return { ...c, link: r ? { codUsu: r.codUsu, nomeUsu: r.nomeUsu, verifiedAt: r.verifiedAt } : null };
    });
  }

  /** opts.whatsapp=false: confirmação pelo portal (MCP normal), não depende do assistente no WhatsApp. */
  async link(actor: Actor, input: { clientId: string; login: string; password: string }, opts: { whatsapp?: boolean } = {}): Promise<ErpLinkCompany> {
    const company = (await this.eligible(actor, opts)).find((c) => c.id === input.clientId);
    if (!company) throw new ForbiddenException(opts.whatsapp === false ? 'Empresa sem acesso.' : 'Empresa sem acesso ou sem o assistente no WhatsApp liberado.');
    const kUser = `u:${actor.sub}`;
    const kCompany = `uc:${actor.sub}:${input.clientId}`;
    this.perUser.check([kUser]);
    this.perCompany.check([kCompany]);

    const rec = await this.clients.findRecord(input.clientId);
    if (!rec || rec.apiType !== 'legacy') {
      throw new BadRequestException('Esta empresa não permite conferir o usuário do Sankhya por login.');
    }
    const secrets = await this.clients.resolveSecrets(input.clientId);
    const loginShown = String(input.login ?? '').trim().slice(0, 40);
    const r = await verifyErpUser(
      {
        baseUrl: rec.baseUrl,
        login: input.login,
        password: input.password,
        serviceUser: secrets.erpUser,
        servicePassword: secrets.erpPassword,
      },
      this.post,
    );
    if (!r.ok) {
      if (COUNTS_AS_FAIL.has(r.reason)) {
        this.perUser.fail([kUser]);
        this.perCompany.fail([kCompany]);
      }
      await this.audit.log({ actorUserId: actor.sub, tokenId: null, clientId: input.clientId,
        action: 'erp.link', result: r.reason === 'inalcancavel' || r.reason === 'erro' ? 'error' : 'denied',
        detail: `login=${loginShown} motivo=${r.reason}` });
      throw COUNTS_AS_FAIL.has(r.reason) ? new ErpCredentialsError(r.detail) : new BadRequestException(r.detail);
    }

    const verifiedAt = new Date().toISOString();
    const saved: ErpLinkRecord = { userId: actor.sub, clientId: input.clientId, codUsu: r.codUsu, nomeUsu: r.nomeUsu, verifiedAt };
    const conflict = await this.store.mutate<ErpLinkRecord, boolean>(ERP_LINKS, (rows) => {
      // um usuário do Sankhya fica ligado a uma só pessoa do portal, por empresa. Exceção: o SUP
      // (CODUSU 0) pode ser de mais de uma pessoa (decisão do dono, 08/12/2026): quem tem a senha do
      // SUP já é o SUP no Sankhya; a auditoria continua registrando cada pessoa.
      if (saved.codUsu !== SUP && rows.some((x) => x.clientId === saved.clientId && x.codUsu === saved.codUsu && x.userId !== saved.userId)) {
        return { rows, result: true };
      }
      return {
        rows: [...rows.filter((x) => !(x.userId === saved.userId && x.clientId === saved.clientId)), saved],
        result: false,
      };
    });
    if (conflict) {
      await this.audit.log({ actorUserId: actor.sub, tokenId: null, clientId: input.clientId,
        action: 'erp.link', result: 'denied', detail: `login=${loginShown} codUsu=${r.codUsu} motivo=ja-vinculado` });
      throw new ConflictException('Este usuário do Sankhya já está vinculado a outra pessoa do portal.');
    }
    this.perUser.reset(kUser);
    this.perCompany.reset(kCompany);
    await this.audit.log({ actorUserId: actor.sub, tokenId: null, clientId: input.clientId,
      action: 'erp.link', result: 'ok', detail: `codUsu=${r.codUsu} nomeUsu=${r.nomeUsu}` });
    return { ...company, link: { codUsu: r.codUsu, nomeUsu: r.nomeUsu, verifiedAt } };
  }

  async unlink(actor: Actor, clientId: string): Promise<void> {
    const removed = await this.store.mutate<ErpLinkRecord, boolean>(ERP_LINKS, (rows) => {
      const next = rows.filter((x) => !(x.userId === actor.sub && x.clientId === clientId));
      return { rows: next, result: next.length !== rows.length };
    });
    if (removed) {
      await this.audit.log({ actorUserId: actor.sub, tokenId: null, clientId, action: 'erp.unlink', result: 'ok' });
    }
  }

  /** Vínculo da pessoa na empresa (código, nome e quando foi conferido); null = sem vínculo. */
  async linkOf(userId: string, clientId: string): Promise<ErpLinkRecord | null> {
    return (await this.store.readAll<ErpLinkRecord>(ERP_LINKS)).find((x) => x.userId === userId && x.clientId === clientId) ?? null;
  }

  /** CODUSU vinculado (para o resolve do gateway); null = sem vínculo. */
  async codUsuFor(userId: string, clientId: string): Promise<number | null> {
    const r = (await this.store.readAll<ErpLinkRecord>(ERP_LINKS)).find((x) => x.userId === userId && x.clientId === clientId);
    return r ? r.codUsu : null;
  }
}
