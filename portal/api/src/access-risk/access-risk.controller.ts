import { Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { GrantsService } from '../grants/grants.service';
import { AccessRiskService, ChallengeView, CredentialNetworkRecord } from './access-risk.service';

/** Confirmação de acesso de rede nova e redes conhecidas dos tokens do próprio usuário. */
@Controller('me/access')
@UseGuards(JwtAuthGuard)
export class AccessRiskController {
  constructor(
    private readonly risk: AccessRiskService,
    private readonly grants: GrantsService,
  ) {}

  @Get('challenges/:id')
  async view(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<ChallengeView> {
    const meus = user.role === 'admin' ? null : new Set((await this.grants.listByUser(user.sub)).map((g) => g.clientId));
    return this.risk.view(id, user.sub, Date.now(), meus);
  }

  @Post('challenges/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.risk.approve(id, user.sub);
  }

  @Post('challenges/:id/block')
  @HttpCode(200)
  block(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.risk.block(id, user.sub);
  }

  @Get('tokens/:tokenId/networks')
  networks(@CurrentUser() user: AuthUser, @Param('tokenId') tokenId: string): Promise<CredentialNetworkRecord[]> {
    return this.risk.networksOf(tokenId, user.sub);
  }

  @Delete('networks/:id')
  @HttpCode(204)
  async forget(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.risk.forgetNetwork(id, user.sub);
  }
}
