import {
  ForbiddenException,
  Injectable,
  Optional,
  NotFoundException,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TokensService } from '../tokens/tokens.service';
import { UsersService } from '../users/users.service';
import { GrantsService } from '../grants/grants.service';
import { ClientsService } from '../clients/clients.service';
import { VpnService } from '../vpn/vpn.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from '../oauth/oauth.service';
import { Access, capAccess, PermissaoDados } from '../grants/grant.types';
import {
  ActivatorConfig,
  ApiType,
  DatabaseType,
  FeaturesConfig,
  isProductionEnv,
  sessionHoursOf,
  sessionExpiredFor,
  WHATSAPP_DEFAULT_BLOCKED_TABLES,
  WriteStrategy,
} from '../clients/client.types';
import { TokenPurpose } from '../tokens/token.types';
import { AccessRiskService } from '../access-risk/access-risk.service';
import { ErpLinksService } from '../erp-links/erp-links.service';
import { WaLoginService } from '../wa-login/wa-login.service';
import { ToolCallsService } from '../audit/tool-calls.service';
import { allowedToolsFor, erpPermissionsFor, maskPersonalDataFor } from './channel-policy';
import { GlossarioItem } from '../clients/glossario';

/** Resposta da conferência: a credencial vale; `stepUp` = rede nova esperando o dono confirmar. */
export interface CheckResult {
  ok: true;
  stepUp: { confirmUrl: string; network: string; expiresAt: string } | null;
  /** Permissão que vale agora na empresa ativa; null = sessão sem empresa. */
  permissaoDados: PermissaoDados | null;
}

/** Item da lista de clientes que uma identidade pode acessar (slim, p/ o MCP). */
export interface MyClientItem {
  clientId: string;
  name: string;
  environment: string;
  apiType: ApiType;
  access: Access;
  isProduction: boolean;
  /** true quando a concessão é de escrita mas o token é só de leitura (teto). */
  tokenReadOnly: boolean;
  /** Opt-in de features por empresa; null = tudo desligado. */
  features?: FeaturesConfig | null;
}

/**
 * Resposta de my-clients: além da lista (filtrada por concessão), diz o modo da
 * identidade. `single` = a sessão trava num cliente (OAuth com cliente fixo);
 * `multi` = o cliente-alvo é escolhido na sessão (OAuth amplo / token de agente).
 * `pinnedClientId` só vem no modo single, para o MCP auto-selecionar sem fricção.
 */
export interface MyClientsResult {
  mode: 'single' | 'multi';
  pinnedClientId: string | null;
  clients: MyClientItem[];
  /** Ferramentas permitidas pelo uso do token (WhatsApp); null = regras normais. */
  allowedTools: string[] | null;
}

export interface ResolveResult {
  clientId: string;
  name: string;
  environment: string;
  baseUrl: string;
  apiType: ApiType;
  /** Banco do ERP (dialeto das escritas DMEXE); null = não informado. */
  databaseType?: DatabaseType | null;
  access: Access;
  /** true quando a concessão é de escrita mas o token é só de leitura (teto). */
  tokenReadOnly: boolean;
  secrets: Record<string, string>;
  /** Rótulo da rede VPN exigida pelo baseUrl (metadado; null se não houver). */
  vpnNetwork?: string | null;
  /**
   * Status da VPN do cliente: 'inactive' quando a rede do
   * cliente não está conectada — o MCP recusa o login em vez de cair em outra LAN.
   */
  vpnStatus?: string | null;
  /** Relay de escrita (McpRelayAction): IDBTNACAO; null = sem relay. */
  relayActionId?: string | null;
  /** Estratégia de escrita do MCP; null = default (auto). */
  writeStrategy?: WriteStrategy | null;
  /** Ativador de eventos (cache); null = não cadastrado. */
  activator?: ActivatorConfig | null;
  /** Opt-in de features por empresa; null = tudo desligado. */
  features?: FeaturesConfig | null;
  /** Tabelas que esta credencial não pode consultar ("TFP*" = prefixo); null = sem restrição. */
  blockedTables?: string[] | null;
  /** Ferramentas permitidas (canal WhatsApp); o gateway recusa as outras. null = sem lista. */
  allowedTools: string[] | null;
  /** Mascarar CPF/CNPJ, e-mail, telefone, endereço etc. no resultado (canal WhatsApp). */
  maskPersonalData: boolean;
  /** O que esta pessoa recebe na conversa neste cliente, em qualquer canal. */
  permissaoDados: PermissaoDados;
  /** CODUSU do Sankhya que o usuário provou ser dele (login); null = sem vínculo. */
  erpCodUsu: number | null;
  /** true = o gateway aplica as permissões de tela do Sankhya desse CODUSU (canal WhatsApp). */
  erpPermissions: boolean;
  /** Glossário da empresa (definições de negócio para o agente); [] = sem glossário. */
  glossario: GlossarioItem[];
  /** Nome, cor e logo da empresa para os relatórios; sem identidade cadastrada, só o nome. */
  branding: { nome: string; cor: string | null; logo: string | null };
}

/**
 * Coração da API interna: valida token de agente + concessão e devolve os
 * segredos em claro para o MCP falar com o ERP. Tudo auditado (sem segredos
 * no log).
 */
@Injectable()
export class InternalService {
  constructor(
    private readonly tokens: TokensService,
    private readonly users: UsersService,
    private readonly grants: GrantsService,
    private readonly clients: ClientsService,
    private readonly vpn: VpnService,
    private readonly audit: AuditService,
    private readonly oauth: OauthService,
    @Optional() private readonly risk?: AccessRiskService,
    @Optional() private readonly toolCalls?: ToolCallsService,
    @Optional() private readonly erpLinks?: ErpLinksService,
    @Optional() private readonly waLogin?: WaLoginService,
  ) {}

  /**
   * Auditoria por chamada de ferramenta (gateway → portal). A identidade vem do token,
   * nunca do gateway: o portal descobre usuário, token e canal.
   */
  async recordToolCall(dto: {
    agentToken?: string;
    oauthToken?: string;
    clientId?: string;
    tool: string;
    outcome: 'ok' | 'erro' | 'recusa';
    detail?: string;
    args?: Record<string, unknown>;
    rows?: number;
    ms?: number;
    sessionId?: string;
    integracaoCodUsu?: number;
    certificacao?: Record<string, unknown>; dadosPessoais?: Record<string, unknown>;
  }): Promise<{ ok: true }> {
    let who: { userId: string; tokenId: string; via: 'agent-token' | 'oauth'; channel: 'mcp' | 'whatsapp' } | null = null;
    if (dto.agentToken) {
      const t = await this.tokens.verify(dto.agentToken);
      if (t) who = { userId: t.userId, tokenId: t.id, via: 'agent-token', channel: t.purpose === 'whatsapp' ? 'whatsapp' : 'mcp' };
    } else if (dto.oauthToken) {
      const id = await this.oauth.verifyAccessToken(dto.oauthToken, false);
      if (id) who = { userId: id.userId, tokenId: id.tokenId, via: 'oauth', channel: 'mcp' };
    }
    if (!who) throw new UnauthorizedException('credencial inválida');
    if (!this.toolCalls) return { ok: true };
    await this.toolCalls.record({
      ...who,
      clientId: dto.clientId ?? null,
      tool: dto.tool,
      outcome: dto.outcome,
      detail: dto.detail ?? null,
      args: dto.args,
      rows: dto.rows ?? null,
      ms: dto.ms ?? null,
      sessionId: dto.sessionId ?? null,
      integracaoCodUsu: dto.integracaoCodUsu ?? null,
      certificacao: dto.certificacao, dadosPessoais: dto.dadosPessoais,
    });
    return { ok: true };
  }

  /** Caminho legado: (token de agente, clientId) → segredos. */
  async resolve(agentToken: string, clientId: string): Promise<ResolveResult> {
    const token = await this.tokens.verifyAndTouch(agentToken);
    if (!token) {
      await this.audit.log({
        actorUserId: null,
        tokenId: null,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: 'token inválido/expirado',
      });
      throw new UnauthorizedException('token de agente inválido ou expirado');
    }

    // escopo do token (se restrito a clientes)
    if (token.clientIds && !token.clientIds.includes(clientId)) {
      await this.audit.log({
        actorUserId: token.userId,
        tokenId: token.id,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: 'cliente fora do escopo do token',
      });
      throw new ForbiddenException('cliente fora do escopo do token');
    }

    return this.resolveForUser(
      token.userId,
      clientId,
      token.id,
      'agent-token',
      token.maxAccess ?? null,
      token.purpose ?? null,
    );
  }

  /**
   * Caminho OAuth (ChatGPT/claude.ai): o access token já está vinculado a
   * (userId, clientId) no consentimento; a permissão de leitura/escrita é
   * re-derivada agora a partir das concessões vigentes.
   */
  async resolveByOAuth(oauthToken: string): Promise<ResolveResult> {
    const id = await this.oauth.verifyAccessToken(oauthToken);
    if (!id) {
      await this.audit.log({
        actorUserId: null,
        tokenId: null,
        clientId: null,
        action: 'resolve',
        result: 'denied',
        detail: 'token OAuth inválido/expirado',
      });
      throw new UnauthorizedException('token OAuth inválido ou expirado');
    }
    if (id.clientId === null) {
      // Token de escopo amplo: o cliente-alvo precisa ser escolhido na sessão.
      await this.audit.log({
        actorUserId: id.userId,
        tokenId: id.tokenId,
        clientId: null,
        action: 'resolve',
        result: 'denied',
        detail: 'token amplo exige cliente selecionado (use clientId)',
      });
      throw new UnauthorizedException(
        'token amplo exige cliente selecionado (selecionar_cliente)',
      );
    }
    return this.resolveForUser(id.userId, id.clientId, id.tokenId, 'oauth', id.maxAccess, null, id.sessionStartedAt);
  }

  /**
   * Caminho OAuth com cliente escolhido na sessão (selecionar_cliente). Para
   * token fixo, o selecionado precisa bater com o alvo do token; para token
   * amplo (clientId=null), resolve o cliente escolhido validando a concessão.
   */
  async resolveByOAuthForClient(
    oauthToken: string,
    selectedClientId: string,
  ): Promise<ResolveResult> {
    const id = await this.oauth.verifyAccessToken(oauthToken);
    if (!id) {
      await this.audit.log({
        actorUserId: null,
        tokenId: null,
        clientId: selectedClientId,
        action: 'resolve',
        result: 'denied',
        detail: 'token OAuth inválido/expirado',
      });
      throw new UnauthorizedException('token OAuth inválido ou expirado');
    }
    if (id.clientId !== null && id.clientId !== selectedClientId) {
      // Downgrade/confusão de alvo: o token é fixo noutro cliente.
      await this.audit.log({
        actorUserId: id.userId,
        tokenId: id.tokenId,
        clientId: selectedClientId,
        action: 'resolve',
        result: 'denied',
        detail: `alvo selecionado (${selectedClientId}) difere do cliente fixo do token`,
      });
      throw new ForbiddenException(
        'cliente selecionado difere do cliente autorizado neste token',
      );
    }
    return this.resolveForUser(
      id.userId,
      selectedClientId,
      id.tokenId,
      'oauth',
      id.maxAccess,
      null,
      id.sessionStartedAt,
    );
  }

  /**
   * Lista os clientes que uma identidade (token de agente OU OAuth) pode
   * acessar. Sempre filtrada por concessão (admin enxerga todos); token com
   * escopo `clientIds` restringe ainda mais; token OAuth fixo devolve só o seu.
   * Nunca lista clientes de outro usuário (anti-enumeração).
   */
  /**
   * Recusa do MCP por falta de vínculo com o usuário do Sankhya: se a pessoa já confirmou
   * (ex.: depois de abrir o link), devolve o CODUSU para o gateway seguir sem reconectar; senão,
   * um link de uso único (1 h) para a página de confirmação dessa empresa. A senha do Sankhya só
   * é digitada na página. Token do WhatsApp tem o próprio fluxo (link de login): recusado aqui.
   */
  async sankhyaVinculo(
    agentToken: string | undefined,
    oauthToken: string | undefined,
    clientId: string,
  ): Promise<{ codUsu: number } | { url: string; empresa: string; minutos: number }> {
    let userId: string;
    if (agentToken) {
      const t = await this.tokens.verifyAndTouch(agentToken);
      if (!t) throw new UnauthorizedException('token de agente inválido ou expirado');
      if (t.purpose === 'whatsapp') throw new ForbiddenException('o WhatsApp confirma pelo link de login do próprio canal');
      userId = t.userId;
    } else if (oauthToken) {
      const id = await this.oauth.verifyAccessToken(oauthToken);
      if (!id) throw new UnauthorizedException('token OAuth inválido ou expirado');
      userId = id.userId;
    } else {
      throw new UnauthorizedException('informe agentToken ou oauthToken');
    }
    // só empresa que esta credencial alcança (mesma regra da lista de clientes do MCP)
    const mine = await this.myClients(agentToken, oauthToken);
    const alvo = mine.clients.find((c) => c.clientId === clientId);
    if (!alvo) throw new ForbiddenException('empresa fora do alcance desta credencial');
    const user = await this.users.findById(userId);
    if (!user || !user.active) throw new UnauthorizedException('usuário inexistente ou inativo');
    const codUsu = (await this.erpLinks?.codUsuFor(user.id, clientId)) ?? null;
    if (codUsu !== null) return { codUsu };
    if (!this.waLogin) throw new ServiceUnavailableException('confirmação indisponível');
    const url = await this.waLogin.portalLinkUrl({ sub: user.id, role: user.role }, clientId);
    return { url, empresa: `${alvo.name} (${alvo.environment})`, minutos: 60 };
  }

  async myClients(
    agentToken?: string,
    oauthToken?: string,
  ): Promise<MyClientsResult> {
    let userId: string;
    let scopeClientIds: string[] | null = null; // escopo do token de agente
    let pinnedClientId: string | null | undefined; // OAuth fixo (string) / amplo (null)
    let cap: Access | null = null; // teto de acesso do token ('read')
    let tokenId: string | null = null; // para a auditoria mostrar qual token
    let fixedToken = false; // token smcp_ (não WhatsApp): empresas "só login" ficam de fora
    let sessionStartedAt: string | null = null; // OAuth: prazo da sessão por empresa
    let purpose: TokenPurpose | null = null; // uso do token (WhatsApp tem lista de ferramentas)

    if (agentToken) {
      const t = await this.tokens.verifyAndTouch(agentToken);
      if (!t) throw new UnauthorizedException('token de agente inválido ou expirado');
      userId = t.userId;
      scopeClientIds = t.clientIds ?? null;
      cap = t.maxAccess ?? null;
      tokenId = t.id;
      fixedToken = t.purpose !== 'whatsapp';
      purpose = t.purpose ?? null;
    } else if (oauthToken) {
      const id = await this.oauth.verifyAccessToken(oauthToken);
      if (!id) throw new UnauthorizedException('token OAuth inválido ou expirado');
      userId = id.userId;
      pinnedClientId = id.clientId; // pode ser null (amplo)
      cap = id.maxAccess;
      tokenId = id.tokenId;
      sessionStartedAt = id.sessionStartedAt;
    } else {
      throw new UnauthorizedException('informe agentToken ou oauthToken');
    }

    const user = await this.users.findById(userId);
    if (!user || !user.active) {
      throw new UnauthorizedException('usuário inexistente ou inativo');
    }

    const all = await this.clients.list();
    const isAdmin = user.role === 'admin';
    const byClient = isAdmin
      ? null
      : new Map(
          (await this.grants.listByUser(userId)).map((g) => [g.clientId, g.access]),
        );

    const items = all
      .filter((c) => c.active)
      .filter((c) => isAdmin || byClient!.has(c.id))
      // escopo do token de agente (se restrito)
      .filter((c) => !scopeClientIds || scopeClientIds.includes(c.id))
      // OAuth fixo: só o cliente do token
      .filter((c) => pinnedClientId == null || c.id === pinnedClientId)
      // segurança da empresa: "só login" e prazo da sessão
      .filter((c) => !(fixedToken && c.features?.security?.oauthOnly))
      .filter((c) => !sessionExpiredFor(sessionStartedAt, c.features ?? null))
      .map<MyClientItem>((c) => {
        const granted: Access = isAdmin ? 'write' : byClient!.get(c.id)!;
        const access = capAccess(granted, cap);
        return {
          clientId: c.id,
          name: c.name,
          environment: c.environment,
          apiType: c.apiType,
          access,
          isProduction: isProductionEnv(c.environment),
          tokenReadOnly: granted === 'write' && access === 'read',
          features: c.features ?? null,
        };
      });

    // Modo da identidade: OAuth com cliente fixo (string) trava a sessão
    // (single); token de agente e OAuth amplo (null) escolhem na sessão (multi).
    const pinned = typeof pinnedClientId === 'string' ? pinnedClientId : null;
    const mode: 'single' | 'multi' = pinned ? 'single' : 'multi';

    await this.audit.log({
      actorUserId: userId,
      tokenId,
      clientId: null,
      action: 'my-clients',
      result: 'ok',
      detail: `itens=${items.length} modo=${mode} via=${agentToken ? 'agent-token' : 'oauth'}`,
    });
    return { mode, pinnedClientId: pinned, clients: items, allowedTools: allowedToolsFor(purpose) };
  }

  /** Núcleo compartilhado: valida usuário + concessão + cliente e devolve segredos. */
  /**
   * Regras de acesso de uma identidade a um cliente, na hora: usuário ativo, concessão
   * vigente (admin = todas), teto do token, cliente ativo, "só login" e prazo da sessão.
   * Usada pelo resolve (abre a sessão) e pelo check (sessão já aberta). Recusa = exceção.
   */
  private async authorize(
    userId: string,
    clientId: string,
    tokenId: string,
    via: 'agent-token' | 'oauth',
    cap: Access | null,
    purpose: TokenPurpose | null,
    sessionStartedAt: string | null,
    action: 'resolve' | 'check',
  ) {
    const user = await this.users.findById(userId);
    if (!user || !user.active) {
      await this.audit.log({
        actorUserId: userId,
        tokenId,
        clientId,
        action,
        result: 'denied',
        detail: `usuário inexistente/inativo (${via})`,
      });
      throw new UnauthorizedException('usuário inexistente ou inativo');
    }

    // número da empresa no WhatsApp: a sessão só vale enquanto o usuário tiver "Permite WhatsApp"
    if (purpose === 'whatsapp' && !user.whatsappAllowed && (await this.waLogin?.isCompanySessionToken(tokenId))) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId,
        clientId,
        action,
        result: 'denied',
        detail: 'sem "Permite WhatsApp" (número da empresa)',
      });
      throw new ForbiddenException('Este usuário não tem mais acesso pelo WhatsApp.');
    }

    // acesso: admin tem write; demais dependem da concessão
    let access: Access | null;
    if (user.role === 'admin') access = 'write';
    else access = await this.grants.accessOf(user.id, clientId);
    if (!access) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId,
        clientId,
        action,
        result: 'denied',
        detail: 'sem concessão para o cliente',
      });
      throw new ForbiddenException('sem concessão para este cliente');
    }

    // teto do token: um token só de leitura nunca recebe escrita
    const granted = access;
    access = capAccess(access, cap);
    const tokenReadOnly = granted === 'write' && access === 'read';

    const client = await this.clients.findRecord(clientId);
    if (!client || !client.active) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId,
        clientId,
        action,
        result: 'denied',
        detail: 'cliente inexistente/inativo',
      });
      throw new NotFoundException('cliente inexistente ou inativo');
    }

    // Segurança da empresa (F4).
    const security = client.features?.security ?? null;
    if (via === 'agent-token' && purpose !== 'whatsapp' && security?.oauthOnly) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId,
        clientId,
        action,
        result: 'denied',
        detail: 'empresa só aceita login (OAuth); token fixo recusado',
      });
      throw new ForbiddenException(
        'Esta empresa só aceita agentes conectados por login. No portal, abra "Conectar agente" e use a conexão por login (OAuth) em vez do token fixo.',
      );
    }
    if (via === 'oauth' && sessionExpiredFor(sessionStartedAt, client.features ?? null)) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId,
        clientId,
        action,
        result: 'denied',
        detail: `sessão passou de ${sessionHoursOf(client.features)} h para esta empresa`,
      });
      throw new UnauthorizedException('A sessão expirou para esta empresa. Entre de novo para continuar.');
    }

    return { user, client, access, tokenReadOnly };
  }

  /**
   * Status da VPN do cliente (API interna, consultado pelo MCP antes do login).
   * Cliente sem VPN → `{ vpnNetwork: null, status: null }`.
   */
  async vpnStatusForClient(
    clientId: string,
  ): Promise<{ vpnNetwork: string | null; status: string | null }> {
    const client = await this.clients.findRecord(clientId);
    if (!client) throw new NotFoundException('cliente não encontrado');
    // Só o vínculo explícito: faixas iguais podem ser de clientes diferentes.
    const net = client.vpnNetworkId ? await this.vpn.findRecord(client.vpnNetworkId) : undefined;
    if (!net) return { vpnNetwork: null, status: null };
    return { vpnNetwork: net.label, status: await this.vpn.statusOf(net) };
  }

  private async resolveForUser(
    userId: string,
    clientId: string,
    tokenId: string,
    via: 'agent-token' | 'oauth',
    cap: Access | null = null,
    purpose: TokenPurpose | null = null,
    sessionStartedAt: string | null = null,
  ): Promise<ResolveResult> {
    const { user, access, tokenReadOnly } = await this.authorize(
      userId, clientId, tokenId, via, cap, purpose, sessionStartedAt, 'resolve',
    );

    const { rec: client, secrets } = await this.clients.acesso(clientId);

    // rede VPN do cliente: só o vínculo explícito (faixas iguais
    // podem ser de clientes diferentes, então não se deduz pelo IP do baseUrl)
    let vpnNetwork: string | null = null;
    let vpnStatus: string | null = null;
    try {
      const net = client.vpnNetworkId
        ? await this.vpn.findRecord(client.vpnNetworkId)
        : undefined;
      vpnNetwork = net?.label ?? null;
      vpnStatus = net ? await this.vpn.statusOf(net) : null;
    } catch {
      vpnNetwork = null;
      vpnStatus = null;
    }

    await this.audit.log({
      actorUserId: user.id,
      tokenId,
      clientId,
      action: 'resolve',
      result: 'ok',
      detail: `apiType=${client.apiType} access=${access}${cap === 'read' ? ' teto=leitura' : ''} via=${via}${vpnNetwork ? ` vpn=${vpnNetwork}` : ''}`,
    });

    return {
      clientId: client.id,
      name: client.name,
      environment: client.environment,
      baseUrl: client.baseUrl,
      apiType: client.apiType,
      databaseType: client.databaseType ?? null,
      access,
      tokenReadOnly,
      secrets,
      vpnNetwork,
      vpnStatus,
      relayActionId: client.relayActionId ?? null,
      writeStrategy: client.writeStrategy ?? null,
      activator: client.activator ?? null,
      features: client.features ?? null,
      blockedTables: blockedTablesFor(purpose, client.features ?? null),
      allowedTools: allowedToolsFor(purpose),
      maskPersonalData: maskPersonalDataFor(purpose),
      permissaoDados: await this.grants.permissaoDados(user.id, client.id),
      erpCodUsu: (await this.erpLinks?.codUsuFor(user.id, client.id)) ?? null,
      erpPermissions: erpPermissionsFor(purpose, client.features ?? null),
      glossario: client.glossario ?? [],
      branding: {
        nome: client.branding?.displayName || client.name,
        cor: client.branding?.primaryColor ?? null,
        logo: client.branding?.logoDataUrl ?? null,
      },
    };
  }

  /**
   * Confere se a credencial de uma sessão aberta no gateway ainda vale (revogada, expirada,
   * sessão encerrada). Chamado periodicamente pelo gateway; sem segredos na resposta.
   */
  async check(
    agentToken?: string,
    oauthToken?: string,
    from: { clientIp?: string | null; userAgent?: string | null } = {},
    session: { clientId?: string | null; access?: Access | null } = {},
  ): Promise<CheckResult> {
    const clientId = session.clientId || null;
    const permissaoDe = (userId: string) => (clientId ? this.grants.permissaoDados(userId, clientId) : null);
    if (agentToken) {
      const t = await this.tokens.verifyAndTouch(agentToken);
      if (t) {
        // A sessão aberta reconfere a empresa ativa: concessão, escopo do token, cliente.
        if (clientId) {
          if (t.clientIds && !t.clientIds.includes(clientId)) {
            throw new ForbiddenException('cliente fora do escopo do token');
          }
          const r = await this.authorize(t.userId, clientId, t.id, 'agent-token', t.maxAccess ?? null, t.purpose ?? null, null, 'check');
          this.assertNotDowngraded(session.access ?? null, r.access);
        }
        // F5: token fixo usado de uma rede nova espera o dono confirmar pelo link.
        const verdict = this.risk
          ? await this.risk.evaluate({ token: t, clientIp: from.clientIp, userAgent: from.userAgent })
          : { status: 'ok' as const };
        return {
          ok: true,
          stepUp: verdict.status === 'step_up'
            ? { confirmUrl: verdict.confirmUrl, network: verdict.network, expiresAt: verdict.expiresAt }
            : null,
          permissaoDados: await permissaoDe(t.userId),
        };
      }
    } else if (oauthToken) {
      const id = await this.oauth.verifyAccessToken(oauthToken);
      if (id) {
        if (clientId) {
          if (id.clientId !== null && id.clientId !== clientId) {
            throw new ForbiddenException('cliente selecionado difere do cliente autorizado neste token');
          }
          const r = await this.authorize(id.userId, clientId, id.tokenId, 'oauth', id.maxAccess, null, id.sessionStartedAt, 'check');
          this.assertNotDowngraded(session.access ?? null, r.access);
        }
        return { ok: true, stepUp: null, permissaoDados: await permissaoDe(id.userId) };
      }
    }
    throw new UnauthorizedException('credencial revogada ou expirada; conecte de novo');
  }

  /** Sessão aberta com escrita cuja concessão virou leitura: precisa reabrir com o acesso novo. */
  private assertNotDowngraded(sessionAccess: Access | null, now: Access): void {
    if (sessionAccess === 'write' && now !== 'write') {
      throw new ForbiddenException('o acesso a este cliente mudou para leitura; conecte de novo');
    }
  }


  /**
   * Write-back dos nós do ativador descobertos pelo REGISTER (chamado pelo MCP
   * via X-Internal-Key). Não depende de token de agente; auditado.
   */
  async recordActivatorNodes(
    clientId: string,
    nodes: string[],
    cluster?: boolean,
  ): Promise<{ clientId: string; expectedNodes: string[] }> {
    const saved = await this.clients.setActivatorNodes(clientId, nodes, cluster);
    await this.audit.log({
      actorUserId: null,
      tokenId: null,
      clientId,
      action: 'activator-nodes',
      result: 'ok',
      detail: `nós=${saved.length}${typeof cluster === 'boolean' ? ` cluster=${cluster}` : ''}`,
    });
    return { clientId, expectedNodes: saved };
  }
}

export { sessionExpiredFor } from '../clients/client.types';

/** Tabelas protegidas por uso do token. Só o token do WhatsApp tem restrição (padrão ou da empresa). */
export function blockedTablesFor(purpose: TokenPurpose | null, features: FeaturesConfig | null): string[] | null {
  if (purpose !== 'whatsapp') return null;
  const own = features?.whatsapp?.blockedTables;
  const list = own === undefined || own === null ? WHATSAPP_DEFAULT_BLOCKED_TABLES : own;
  return list.length ? [...list] : null;
}
