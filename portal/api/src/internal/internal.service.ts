import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { TokensService } from '../tokens/tokens.service';
import { UsersService } from '../users/users.service';
import { GrantsService } from '../grants/grants.service';
import { ClientsService } from '../clients/clients.service';
import { VpnService } from '../vpn/vpn.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from '../oauth/oauth.service';
import { Access } from '../grants/grant.types';
import {
  ActivatorConfig,
  ApiType,
  WriteStrategy,
} from '../clients/client.types';

export interface ResolveResult {
  clientId: string;
  name: string;
  environment: string;
  baseUrl: string;
  apiType: ApiType;
  access: Access;
  secrets: Record<string, string>;
  /** Rótulo da rede VPN exigida pelo baseUrl (metadado; null se não houver). */
  vpnNetwork?: string | null;
  /** Relay de escrita (McpRelayAction): IDBTNACAO; null = sem relay. */
  relayActionId?: string | null;
  /** Estratégia de escrita do MCP; null = default (auto). */
  writeStrategy?: WriteStrategy | null;
  /** Ativador de eventos (cache); null = não cadastrado. */
  activator?: ActivatorConfig | null;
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
  ) {}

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

    return this.resolveForUser(token.userId, clientId, token.id, 'agent-token');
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
    return this.resolveForUser(id.userId, id.clientId, id.tokenId, 'oauth');
  }

  /** Núcleo compartilhado: valida usuário + concessão + cliente e devolve segredos. */
  private async resolveForUser(
    userId: string,
    clientId: string,
    tokenId: string,
    via: 'agent-token' | 'oauth',
  ): Promise<ResolveResult> {
    const user = await this.users.findById(userId);
    if (!user || !user.active) {
      await this.audit.log({
        actorUserId: userId,
        tokenId,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: `usuário inexistente/inativo (${via})`,
      });
      throw new UnauthorizedException('usuário inexistente ou inativo');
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
        action: 'resolve',
        result: 'denied',
        detail: 'sem concessão para o cliente',
      });
      throw new ForbiddenException('sem concessão para este cliente');
    }

    const client = await this.clients.findRecord(clientId);
    if (!client || !client.active) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: 'cliente inexistente/inativo',
      });
      throw new NotFoundException('cliente inexistente ou inativo');
    }

    const secrets = await this.clients.resolveSecrets(clientId);

    // rótulo da rede VPN (FK explícita, senão por subnet do baseUrl) — metadado
    let vpnNetwork: string | null = null;
    try {
      const net = client.vpnNetworkId
        ? await this.vpn.findRecord(client.vpnNetworkId)
        : await this.vpn.requiredForBaseUrl(client.baseUrl);
      vpnNetwork = net?.label ?? null;
    } catch {
      vpnNetwork = null;
    }

    await this.audit.log({
      actorUserId: user.id,
      tokenId,
      clientId,
      action: 'resolve',
      result: 'ok',
      detail: `apiType=${client.apiType} access=${access} via=${via}${vpnNetwork ? ` vpn=${vpnNetwork}` : ''}`,
    });

    return {
      clientId: client.id,
      name: client.name,
      environment: client.environment,
      baseUrl: client.baseUrl,
      apiType: client.apiType,
      access,
      secrets,
      vpnNetwork,
      relayActionId: client.relayActionId ?? null,
      writeStrategy: client.writeStrategy ?? null,
      activator: client.activator ?? null,
    };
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
