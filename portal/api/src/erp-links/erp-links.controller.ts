import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { ErpLinksService } from './erp-links.service';
import { LinkErpDto } from './dto';

/** "Seu usuário do Sankhya": vínculo do próprio usuário logado, por empresa. */
@Controller('me/erp-links')
@UseGuards(JwtAuthGuard)
export class ErpLinksController {
  constructor(private readonly links: ErpLinksService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser) {
    return this.links.mine({ sub: user.sub, role: user.role });
  }

  @Post()
  @HttpCode(200)
  link(@CurrentUser() user: AuthUser, @Body() dto: LinkErpDto) {
    return this.links.link({ sub: user.sub, role: user.role }, dto);
  }

  @Delete(':clientId')
  @HttpCode(204)
  async unlink(@CurrentUser() user: AuthUser, @Param('clientId', new ParseUUIDPipe()) clientId: string): Promise<void> {
    await this.links.unlink({ sub: user.sub, role: user.role }, clientId);
  }
}
