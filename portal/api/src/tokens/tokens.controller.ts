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
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<AgentTokenPublic[]> {
    const tokens = await this.tokens.listByUser(user.sub);
    if (user.role === 'admin') return tokens;
    // o login pelo WhatsApp põe o nome da empresa no token: sem acesso a ela, o nome não aparece
    const meus = new Set((await this.grants.listByUser(user.sub)).map((g) => g.clientId));
    return tokens.map((t) => (t.purpose === 'whatsapp' && t.clientIds?.some((id) => !meus.has(id)) ? { ...t, name: 'WhatsApp' } : t));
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
