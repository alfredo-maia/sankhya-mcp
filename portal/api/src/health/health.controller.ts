import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  health() {
    return { ok: true, service: 'sankhya-mcp-portal-api', at: new Date().toISOString() };
  }
}
