import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InternalService, ResolveResult } from './internal.service';
import { ActivatorNodesDto, ResolveDto, ResolveOAuthDto } from './dto';
import { InternalGuard } from './internal.guard';

@Controller('internal')
@UseGuards(InternalGuard)
export class InternalController {
  constructor(private readonly internal: InternalService) {}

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
    return this.internal.resolveByOAuth(dto.oauthToken);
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
