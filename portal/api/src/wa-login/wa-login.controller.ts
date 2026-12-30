import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { InternalGuard } from '../internal/internal.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AlcanceService } from '../alcance/alcance.service';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { clientIp } from '../common/client-ip';
import { WaLoginService } from './wa-login.service';
import { PortalSankhyaLinkDto, SenderDto, WaLoginDto } from './wa-login.types';

/** Página do link enviado no WhatsApp: pública (sem login no portal); o próprio link é a credencial. */
@Controller('public/wa-login')
export class WaLoginPublicController {
  constructor(private readonly wa: WaLoginService) {}

  @Get(':id')
  view(@Param('id') id: string) {
    return this.wa.view(id);
  }

  @Post(':id')
  @HttpCode(200)
  login(@Param('id') id: string, @Body() dto: WaLoginDto, @Req() req: Request) {
    return this.wa.login(id, dto, clientIp(req));
  }
}

/** API interna para o serviço `whatsapp` (X-Internal-Key). */
@Controller('internal/whatsapp')
@UseGuards(InternalGuard)
export class WaLoginInternalController {
  constructor(private readonly wa: WaLoginService) {}

  @Post('numbers')
  @HttpCode(200)
  numbers() {
    return this.wa.numbers();
  }

  @Post('sender')
  @HttpCode(200)
  sender(@Body() dto: SenderDto) {
    return this.wa.sender(dto);
  }
}

/** Número da empresa (admin, em Integrações): estado e pareamento. */
@Controller('clients/:id/whatsapp-number')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'gerente')
export class WaNumberAdminController {
  constructor(
    private readonly wa: WaLoginService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  async status(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    await this.alcance.exigirCliente(user, id, 'ver');
    const meus = await this.alcance.clientes(user);
    return this.wa.numberStatus(id, (outro) => !meus || meus.has(outro));
  }

  @Post('pair')
  @HttpCode(200)
  async pair(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    await this.alcance.exigirCliente(user, id, 'editar');
    return this.wa.pairNumber(id, user.sub);
  }

  @Post('qr')
  @HttpCode(200)
  async qr(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    await this.alcance.exigirCliente(user, id, 'editar');
    return this.wa.numberQr(id);
  }
}

/**
 * Confirmação do usuário do Sankhya depois do login no portal (2FA): vale para o MCP normal. Gera
 * o link de uso único da mesma página com a marca da empresa usada pelo WhatsApp.
 */
@Controller('me/sankhya')
@UseGuards(JwtAuthGuard)
export class PortalSankhyaController {
  constructor(private readonly wa: WaLoginService) {}

  @Get()
  status(@CurrentUser() user: AuthUser) {
    return this.wa.portalStatus({ sub: user.sub, role: user.role });
  }

  @Post('link')
  @HttpCode(200)
  link(@CurrentUser() user: AuthUser, @Body() dto: PortalSankhyaLinkDto) {
    return this.wa.portalLink({ sub: user.sub, role: user.role }, dto.clientIds);
  }
}
