import { Body, Controller, Delete, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AlcanceService } from '../alcance/alcance.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { InternalGuard } from '../internal/internal.guard';
import { WhatsappService } from './whatsapp.service';
import { LinkWhatsappDto, ReportStatusDto } from './dto';

/** Vínculo do próprio usuário (aba Conectar). */
@Controller('me/whatsapp')
@UseGuards(JwtAuthGuard)
export class WhatsappController {
  constructor(
    private readonly wa: WhatsappService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  async mine(@CurrentUser() user: AuthUser) {
    const { link, ...resto } = await this.wa.mine({ sub: user.sub, role: user.role });
    return { ...resto, link: link && { ...link, clientIds: await this.alcance.semEspecial(user, link.clientIds) } };
  }

  @Post()
  @HttpCode(200)
  link(@CurrentUser() user: AuthUser, @Body() dto: LinkWhatsappDto) {
    return this.wa.link({ sub: user.sub, role: user.role }, dto);
  }

  @Post('code')
  @HttpCode(200)
  newCode(@CurrentUser() user: AuthUser) {
    return this.wa.newCode({ sub: user.sub, role: user.role });
  }

  @Post('qr')
  @HttpCode(200)
  qr(@CurrentUser() user: AuthUser) {
    return this.wa.currentQr({ sub: user.sub, role: user.role });
  }

  @Delete()
  @HttpCode(204)
  async unlink(@CurrentUser() user: AuthUser): Promise<void> {
    await this.wa.unlink({ sub: user.sub, role: user.role });
  }
}

/** API interna para o serviço `whatsapp` (X-Internal-Key). */
@Controller('internal/whatsapp')
@UseGuards(InternalGuard)
export class WhatsappInternalController {
  constructor(private readonly wa: WhatsappService) {}

  @Post('links')
  @HttpCode(200)
  links() {
    return this.wa.serviceLinks();
  }

  @Post('status')
  @HttpCode(200)
  status(@Body() dto: ReportStatusDto) {
    return this.wa.reportStatus(dto.instance, { status: dto.status, messageAt: dto.messageAt });
  }
}
