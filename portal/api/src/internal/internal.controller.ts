import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CheckResult,
  InternalService,
  MyClientsResult,
  ResolveResult,
} from './internal.service';
import {
  ActivatorNodesDto,
  CheckDto,
  MyClientsDto,
  ToolCallDto,
  ResolveDto,
  ResolveOAuthDto,
  SankhyaVinculoDto,
} from './dto';
import { InternalGuard } from './internal.guard';
import { VpnService } from '../vpn/vpn.service';
import { VpnAgentReportDto, VpnClientStatusDto } from '../vpn/vpn.dto';
import { VpnAgentDesired } from '../vpn/vpn.types';

@Controller('internal')
@UseGuards(InternalGuard)
export class InternalController {
  constructor(
    private readonly internal: InternalService,
    private readonly vpn: VpnService,
  ) {}

  /**
   * vpn-agent: qual rede deve estar conectada agora (credencial em claro), ou
   * `{ desired: null }` para desconectar. Exige X-Internal-Key.
   */
  @Get('vpn/active')
  async vpnActive(): Promise<{ desired: VpnAgentDesired | null }> {
    return { desired: await this.vpn.desiredForAgent() };
  }

  /**
   * MCP: status da VPN de um cliente, consultado antes de cada login no ERP
   * (uma VPN por vez — a do cliente pode ter sido trocada depois da sessão
   * abrir). `{ vpnNetwork: null }` quando o cliente não usa VPN.
   */
  @Post('vpn/client-status')
  @HttpCode(200)
  async vpnClientStatus(
    @Body() dto: VpnClientStatusDto,
  ): Promise<{ vpnNetwork: string | null; status: string | null }> {
    return this.internal.vpnStatusForClient(dto.clientId);
  }

  /** vpn-agent: relata o estado do túnel. Exige X-Internal-Key. */
  @Post('vpn/status')
  @HttpCode(204)
  async vpnStatus(@Body() dto: VpnAgentReportDto): Promise<void> {
    await this.vpn.reportFromAgent({
      networkId: dto.networkId ?? null,
      state: dto.state,
      lastError: dto.lastError ?? null,
      routes: dto.routes ?? [],
      connectedAt: dto.connectedAt ?? null,
    });
  }

  /**
   * Resolve (agentToken, clientId) -> metadado + segredos em claro.
   * Consumido pelo http-server do MCP (just-in-time). Exige X-Internal-Key.
   */
  @Post('resolve')
  @HttpCode(200)
  resolve(@Body() dto: ResolveDto): Promise<ResolveResult> {
    return this.internal.resolve(dto.agentToken, dto.clientId);
  }

  /**
   * Resolve um access token OAuth → metadado + segredos. O MCP usa este caminho
   * para conectores que autenticam por OAuth (ChatGPT/claude.ai). Exige X-Internal-Key.
   */
  @Post('resolve-oauth')
  @HttpCode(200)
  resolveOAuth(@Body() dto: ResolveOAuthDto): Promise<ResolveResult> {
    // Com clientId (cliente escolhido na sessão) usa o caminho que valida o
    // alvo; sem clientId mantém o comportamento legado (token fixo).
    return dto.clientId
      ? this.internal.resolveByOAuthForClient(dto.oauthToken, dto.clientId)
      : this.internal.resolveByOAuth(dto.oauthToken);
  }

  /**
   * Lista os clientes que a identidade (token de agente OU OAuth) pode acessar.
   * Consumido por selecionar_cliente/listar_clientes do MCP. Exige X-Internal-Key.
   */
  @Post('my-clients')
  @HttpCode(200)
  myClients(@Body() dto: MyClientsDto): Promise<MyClientsResult> {
    return this.internal.myClients(dto.agentToken, dto.oauthToken);
  }

  /**
   * Confere se a credencial de uma sessão aberta ainda vale. O gateway chama isto
   * periodicamente; 401 = derrubar a sessão. Exige X-Internal-Key.
   */
  @Post('check')
  @HttpCode(200)
  check(@Body() dto: CheckDto): Promise<CheckResult> {
    return this.internal.check(dto.agentToken, dto.oauthToken, { clientIp: dto.clientIp, userAgent: dto.userAgent }, { clientId: dto.clientId, access: dto.access });
  }

  /**
   * Recusa por falta de vínculo com o usuário do Sankhya (MCP normal): CODUSU, se já confirmado,
   * ou o link de confirmação de uso único. Exige X-Internal-Key.
   */
  @Post('sankhya-vinculo')
  @HttpCode(200)
  sankhyaVinculo(@Body() dto: SankhyaVinculoDto): ReturnType<InternalService['sankhyaVinculo']> {
    return this.internal.sankhyaVinculo(dto.agentToken, dto.oauthToken, dto.clientId);
  }

  /** Auditoria: o gateway registra cada chamada de ferramenta. Exige X-Internal-Key. */
  @Post('tool-call')
  @HttpCode(200)
  toolCall(@Body() dto: ToolCallDto): Promise<{ ok: true }> {
    return this.internal.recordToolCall(dto);
  }

  /**
   * Write-back dos nós do ativador descobertos pelo REGISTER (MCP → portal).
   * Exige X-Internal-Key; grava expectedNodes no cadastro do cliente.
   */
  @Post('clients/:clientId/activator-nodes')
  @HttpCode(200)
  activatorNodes(
    @Param('clientId', new ParseUUIDPipe()) clientId: string,
    @Body() dto: ActivatorNodesDto,
  ): Promise<{ clientId: string; expectedNodes: string[] }> {
    return this.internal.recordActivatorNodes(clientId, dto.nodes, dto.cluster);
  }
}
