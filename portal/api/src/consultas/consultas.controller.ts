import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { ConsultasService } from './consultas.service';

/**
 * Aba Consultas: o que cada pessoa consultou pelos agentes e pelo WhatsApp. Qualquer
 * usuário logado (com 2FA) vê as próprias consultas e as da equipe abaixo dele; o
 * alcance é calculado no servidor a cada pedido.
 */
@Controller('me/consultas')
@UseGuards(JwtAuthGuard)
export class ConsultasController {
  constructor(private readonly consultas: ConsultasService) {}

  @Get('equipe')
  team(@CurrentUser() user: AuthUser) {
    return this.consultas.team(user.sub);
  }

  /** Dados pessoais entregues à IA, por empresa (docs/lgpd.md). */
  @Get('dados-pessoais')
  dadosPessoais(@CurrentUser() user: AuthUser, @Query('empresa') empresa?: string, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.consultas.dadosPessoais(user.sub, { empresa, de, ate });
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('usuario') usuario?: string,
    @Query('empresa') empresa?: string,
    @Query('canal') canal?: string,
    @Query('de') de?: string,
    @Query('ate') ate?: string,
    @Query('limit') limit?: string,
  ) {
    return this.consultas.list(user.sub, { usuario, empresa, canal, de, ate, limit: limit ? Number(limit) : undefined });
  }
}
