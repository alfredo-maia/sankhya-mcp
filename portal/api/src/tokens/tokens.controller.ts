import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { TokensService, CreatedToken } from './tokens.service';
import { CreateTokenDto } from './dto';
import { AgentTokenPublic } from './token.types';
import { AlcanceService } from '../alcance/alcance.service';
import { GrantsService } from '../grants/grants.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';

/** Tokens de agente do próprio usuário logado. */
@Controller('me/tokens')
@UseGuards(JwtAuthGuard)
export class TokensController {
  constructor(
    private readonly tokens: TokensService,
    private readonly grants: GrantsService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<AgentTokenPublic[]> {
    const [tokens, rotulo] = await Promise.all([this.tokens.listByUser(user.sub), this.alcance.rotuloDeToken(user)]);
    return tokens.map(rotulo);
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateTokenDto,
  ): Promise<CreatedToken> {
    // valida que os clientes pedidos estão entre os concedidos (admin: qualquer)
    if (dto.clientIds && dto.clientIds.length > 0 && user.role !== 'admin') {
      const granted = new Set(
        (await this.grants.listByUser(user.sub)).map((g) => g.clientId),
      );
      const invalid = dto.clientIds.filter((id) => !granted.has(id));
      if (invalid.length > 0) {
        throw new BadRequestException(
          `clientes fora das suas concessões: ${invalid.join(', ')}`,
        );
      }
    }
    return this.tokens.create({
      userId: user.sub,
      name: dto.name,
      clientIds: dto.clientIds ?? null,
      maxAccess: dto.access ?? null,
      expiresInDays: dto.expiresInDays ?? null,
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    await this.tokens.revoke(user.sub, id);
  }
}
