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
import { AuditService } from '../audit/audit.service';
import { Access } from '../grants/grant.types';
import { ApiType } from '../clients/client.types';

export interface ResolveResult {
  clientId: string;
  name: string;
  environment: string;
  baseUrl: string;
  apiType: ApiType;
  access: Access;
  secrets: Record<string, string>;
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
    private readonly audit: AuditService,
  ) {}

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

    const user = await this.users.findById(token.userId);
    if (!user || !user.active) {
      await this.audit.log({
        actorUserId: token.userId,
        tokenId: token.id,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: 'usuário inexistente/inativo',
      });
      throw new UnauthorizedException('usuário inexistente ou inativo');
    }

    // escopo do token (se restrito a clientes)
    if (token.clientIds && !token.clientIds.includes(clientId)) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId: token.id,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: 'cliente fora do escopo do token',
      });
      throw new ForbiddenException('cliente fora do escopo do token');
    }

    // acesso: admin tem write; demais dependem da concessão
    let access: Access | null;
    if (user.role === 'admin') access = 'write';
    else access = await this.grants.accessOf(user.id, clientId);
    if (!access) {
      await this.audit.log({
        actorUserId: user.id,
        tokenId: token.id,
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
        tokenId: token.id,
        clientId,
        action: 'resolve',
        result: 'denied',
        detail: 'cliente inexistente/inativo',
      });
      throw new NotFoundException('cliente inexistente ou inativo');
    }

    const secrets = await this.clients.resolveSecrets(clientId);

    await this.audit.log({
      actorUserId: user.id,
      tokenId: token.id,
      clientId,
      action: 'resolve',
      result: 'ok',
      detail: `apiType=${client.apiType} access=${access}`,
    });

    return {
      clientId: client.id,
      name: client.name,
      environment: client.environment,
      baseUrl: client.baseUrl,
      apiType: client.apiType,
      access,
      secrets,
    };
  }
}
