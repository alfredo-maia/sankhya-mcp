import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { InternalGuard } from '../internal/internal.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AlcanceService } from '../alcance/alcance.service';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { ReceitaIdDto, ReceitaIdentDto, ReceitaSalvarDto } from './dto';
import { ReceitasService } from './receitas.service';

const ident = (dto: ReceitaIdentDto) => ({ agentToken: dto.agentToken, oauthToken: dto.oauthToken, clientId: dto.clientId });

/**
 * Relatórios salvos para o gateway do MCP (X-Internal-Key). A pessoa sai do token da sessão; a
 * empresa é a ativa na sessão e o portal confere se o token a alcança.
 */
@Controller('internal/receitas')
@UseGuards(InternalGuard)
export class ReceitasInternalController {
  constructor(private readonly receitas: ReceitasService) {}

  @Post('listar')
  @HttpCode(200)
  listar(@Body() dto: ReceitaIdentDto) {
    return this.receitas.listar(ident(dto));
  }

  @Post('ler')
  @HttpCode(200)
  ler(@Body() dto: ReceitaIdDto) {
    return this.receitas.ler(ident(dto), dto.id);
  }

  @Post('salvar')
  @HttpCode(200)
  salvar(@Body() dto: ReceitaSalvarDto) {
    return this.receitas.salvar(ident(dto), {
      id: dto.id, nome: dto.nome, descricao: dto.descricao, escopo: dto.escopo, passos: dto.passos, observacoes: dto.observacoes,
    });
  }

  @Post('apagar')
  @HttpCode(200)
  apagar(@Body() dto: ReceitaIdDto) {
    return this.receitas.apagar(ident(dto), dto.id);
  }

  @Post('usar')
  @HttpCode(200)
  usar(@Body() dto: ReceitaIdDto) {
    return this.receitas.usar(ident(dto), dto.id);
  }
}

/** Aba "Relatórios salvos" da página da empresa: só leitura + apagar, para o admin do portal. */
@Controller('clients/:clientId/receitas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'gerente')
export class ReceitasAdminController {
  constructor(
    private readonly receitas: ReceitasService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  async listar(@Param('clientId', new ParseUUIDPipe()) clientId: string, @CurrentUser() user: AuthUser) {
    await this.alcance.exigirCliente(user, clientId);
    return this.receitas.listarDaEmpresa(clientId, await this.alcance.pessoas(user));
  }

  @Delete(':id')
  async apagar(
    @Param('clientId', new ParseUUIDPipe()) clientId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.alcance.exigirCliente(user, clientId);
    return this.receitas.apagarDaEmpresa(user.sub, clientId, id);
  }
}
