import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { InternalService, ResolveResult } from './internal.service';
import { ResolveDto } from './dto';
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
}
