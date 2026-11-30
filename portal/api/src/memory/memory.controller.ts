import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { InternalGuard } from '../internal/internal.guard';
import { MemoryService } from './memory.service';
import {
  ActivityDto,
  BriefingDto,
  CaptureDto,
  ConsolidateDto,
  ForgetDto,
  ListDto,
  ObserveDto,
  RecallDto,
  RememberDto,
} from './dto';

/**
 * API interna de memória (consumida pelo gateway do MCP). Protegida por
 * X-Internal-Key (mesmo guard de `/internal/*`). Cada endpoint resolve a
 * identidade + tenant e delega ao service. Config/identidade inválidas viram
 * HttpException limpa (503/401/403/502), nunca 500 cru — o gateway consegue ler
 * "memória não configurada" de um 503.
 */
@Controller('internal/memory')
@UseGuards(InternalGuard)
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Post('remember')
  @HttpCode(200)
  remember(@Body() dto: RememberDto) {
    return this.memory.remember({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      scope: dto.scope,
      text: dto.text,
    });
  }

  @Post('recall')
  @HttpCode(200)
  recall(@Body() dto: RecallDto) {
    return this.memory.recall({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      query: dto.query,
      limit: dto.limit,
    });
  }

  @Post('forget')
  @HttpCode(200)
  forget(@Body() dto: ForgetDto) {
    return this.memory.forget({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      id: dto.id,
      scope: dto.scope,
    });
  }

  @Post('list')
  @HttpCode(200)
  list(@Body() dto: ListDto) {
    return this.memory.list({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      scope: dto.scope,
      limit: dto.limit,
    });
  }

  @Post('capture')
  @HttpCode(200)
  capture(@Body() dto: CaptureDto) {
    // Captura best-effort: o service NUNCA lança, então respondemos sempre 200.
    return this.memory.capture({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      tool: dto.tool,
      outcome: dto.outcome,
      entities: dto.entities,
    });
  }

  @Post('observe')
  @HttpCode(200)
  observe(@Body() dto: ObserveDto) {
    // Observação de sessão best-effort: o service NUNCA lança → sempre 200.
    return this.memory.observe({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      sessionId: dto.sessionId,
      event: dto.event,
      tool: dto.tool,
      entities: dto.entities,
    });
  }

  @Post('consolidate')
  @HttpCode(200)
  consolidate(@Body() dto: ConsolidateDto) {
    // Manutenção por empresa (cron/ops): o service NUNCA lança → sempre 200.
    // No-op quando o ai-memory não está configurado ou a feature está desligada.
    return this.memory.consolidate({ clientId: dto.clientId });
  }

  @Post('activity')
  @HttpCode(200)
  activity(@Body() dto: ActivityDto) {
    // P6c: atividade recente da empresa (best-effort) — o service NUNCA lança.
    return this.memory.recentActivity({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      limit: dto.limit,
    });
  }

  @Post('briefing')
  @HttpCode(200)
  briefing(@Body() dto: BriefingDto) {
    return this.memory.briefing({
      agentToken: dto.agentToken,
      oauthToken: dto.oauthToken,
      clientId: dto.clientId,
      scope: dto.scope,
      maxChars: dto.maxChars,
    });
  }
}
