import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsObject, IsIn, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { InternalGuard } from '../internal/internal.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AlcanceService } from '../alcance/alcance.service';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { CADERNO_CAMPO, CADERNO_NOME, CadernoMotivo, WA_CADERNO_CAMPOS, WaCadernoService } from './wa-caderno.service';
import { WaMemoryWhoDto } from './wa-memory.controller';

/** `empresa` não escolhe o escopo: só recusa quando a sessão da pessoa já é de outra empresa. */
export class WaCadernoLerDto extends WaMemoryWhoDto {
  @IsUUID() empresa!: string;
}

/** Só nomes de entidade e campo: nenhum texto livre entra no que é compartilhado entre pessoas. */
export class WaCadernoCaminhoDto {
  @IsString() @Matches(CADERNO_NOME) entidade!: string;
  @IsArray() @ArrayMaxSize(WA_CADERNO_CAMPOS) @MaxLength(120, { each: true }) @Matches(CADERNO_CAMPO, { each: true }) filtrar!: string[];
  @IsArray() @ArrayMaxSize(WA_CADERNO_CAMPOS) @MaxLength(120, { each: true }) @Matches(CADERNO_CAMPO, { each: true }) agrupar!: string[];
  @IsArray() @ArrayMaxSize(WA_CADERNO_CAMPOS) @MaxLength(120, { each: true }) @Matches(CADERNO_CAMPO, { each: true }) somar!: string[];
  @IsIn(['subconsulta', 'campo']) motivo!: CadernoMotivo;
}
export class WaCadernoAnotarDto extends WaCadernoLerDto {
  @IsObject() @ValidateNested() @Type(() => WaCadernoCaminhoDto) caminho!: WaCadernoCaminhoDto;
}
export class WaCadernoDescartarDto extends WaCadernoLerDto {
  @IsUUID() id!: string;
}

/** Lado do serviço `whatsapp` (X-Internal-Key). */
@Controller('internal/whatsapp/caderno')
@UseGuards(InternalGuard)
export class WaCadernoInternalController {
  constructor(private readonly caderno: WaCadernoService) {}

  @Post('ler')
  @HttpCode(200)
  ler(@Body() dto: WaCadernoLerDto) {
    return this.caderno.ler(dto);
  }

  @Post('anotar')
  @HttpCode(200)
  anotar(@Body() dto: WaCadernoAnotarDto) {
    return this.caderno.anotar(dto, dto.caminho);
  }

  @Post('descartar')
  @HttpCode(200)
  descartar(@Body() dto: WaCadernoDescartarDto) {
    return this.caderno.descartar(dto, dto.id);
  }
}

/** Aba "Aprendizados" da página da empresa: ver e apagar, só o admin do portal. */
@Controller('clients/:clientId/caderno')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'gerente')
export class WaCadernoAdminController {
  constructor(
    private readonly caderno: WaCadernoService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  async listar(@Param('clientId', new ParseUUIDPipe()) clientId: string, @CurrentUser() user: AuthUser) {
    await this.alcance.exigirCliente(user, clientId, 'ver');
    return this.caderno.listarDaEmpresa(clientId);
  }

  @Delete(':id')
  async apagar(@Param('clientId', new ParseUUIDPipe()) clientId: string, @Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthUser) {
    await this.alcance.exigirCliente(user, clientId, 'editar');
    return this.caderno.apagarDaEmpresa(user.sub, clientId, id);
  }
}
