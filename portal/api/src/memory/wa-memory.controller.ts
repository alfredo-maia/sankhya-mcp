import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { InternalGuard } from '../internal/internal.guard';
import { WaMemoryService } from './wa-memory.service';
import { WaHistoricoService } from './wa-historico.service';

/** Quem fala: a instância e o telefone que o serviço do WhatsApp recebeu. Nada de escopo. */
export class WaMemoryWhoDto {
  @IsString() @Matches(/^snkia-[a-z0-9-]{1,60}$/) instance!: string;
  @IsString() @MaxLength(32) phone!: string;
}

/** `empresa` não escolhe o escopo: só recusa quando a sessão da pessoa já é de outra empresa. */
export class WaMemoryReadDto extends WaMemoryWhoDto {
  @IsOptional() @IsUUID() empresa?: string;
}

export class WaMemoryRememberDto extends WaMemoryReadDto {
  @IsString() @MinLength(1) @MaxLength(1000) texto!: string;
}

/** Uma lembrança é apontada só pelo id curto; o caminho é montado no portal, no escopo da pessoa. */
export class WaMemoryForgetItemDto extends WaMemoryReadDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,40}$/) id!: string;
}

export class WaMemoryReplaceDto extends WaMemoryForgetItemDto {
  @IsString() @MinLength(1) @MaxLength(1000) texto!: string;
}

/**
 * Memória do assistente do WhatsApp (X-Internal-Key, só o serviço `whatsapp`). O corpo não aceita
 * workspace, projeto, usuário nem empresa: o portal descobre a pessoa e a empresa pela sessão dela
 * (com o ValidationPipe global, campos fora do DTO são recusados).
 */
@Controller('internal/whatsapp/memoria')
@UseGuards(InternalGuard)
export class WaMemoryInternalController {
  constructor(
    private readonly mem: WaMemoryService,
    private readonly historico: WaHistoricoService,
  ) {}

  @Post('ler')
  @HttpCode(200)
  ler(@Body() dto: WaMemoryReadDto) {
    return this.mem.ler(dto);
  }

  @Post('lembrar')
  @HttpCode(200)
  lembrar(@Body() dto: WaMemoryRememberDto) {
    return this.mem.lembrar(dto);
  }

  /** /esquecer: apaga a memória e também o histórico de conversas da pessoa nesta empresa. */
  @Post('esquecer')
  @HttpCode(200)
  async esquecer(@Body() dto: WaMemoryWhoDto) {
    const r = await this.mem.esquecer(dto);
    const conversas = await this.historico.apagar(dto);
    return { ...r, conversas };
  }

  @Post('substituir')
  @HttpCode(200)
  substituir(@Body() dto: WaMemoryReplaceDto) {
    return this.mem.substituir(dto);
  }

  @Post('esquecer-item')
  @HttpCode(200)
  esquecerItem(@Body() dto: WaMemoryForgetItemDto) {
    return this.mem.esquecerItem(dto);
  }
}

/** Turno de conversa: a pergunta da pessoa e a resposta final (sem as marcas de memória). */
export class WaHistoricoTurnoDto extends WaMemoryWhoDto {
  // teto grosso do corpo; o portal corta em 1000 e 2000 caracteres depois de mascarar
  @IsString() @MaxLength(6000) pergunta!: string;
  @IsString() @MaxLength(6000) resposta!: string;
}

/**
 * Histórico de conversas do WhatsApp, lado do serviço `whatsapp` (X-Internal-Key): grava o turno.
 * Como na memória, o corpo não aceita usuário, empresa nem escopo.
 */
@Controller('internal/whatsapp/historico')
@UseGuards(InternalGuard)
export class WaHistoricoInternalController {
  constructor(private readonly historico: WaHistoricoService) {}

  @Post('registrar')
  @HttpCode(200)
  registrar(@Body() dto: WaHistoricoTurnoDto) {
    return this.historico.registrar(dto);
  }
}

/**
 * Busca no histórico, para o gateway do MCP (sankhya_conversas_buscar): o token da sessão do
 * WhatsApp e a empresa ativa. Sem campo de usuário: a pessoa sai do token.
 */
export class WaHistoricoBuscarDto {
  @IsOptional() @IsString() @MinLength(8) @MaxLength(400) agentToken?: string;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(400) oauthToken?: string;
  @IsString() @IsUUID() clientId!: string;
  @IsString() @MaxLength(300) q!: string;
}

@Controller('internal/conversas')
@UseGuards(InternalGuard)
export class WaHistoricoBuscaController {
  constructor(private readonly historico: WaHistoricoService) {}

  @Post('buscar')
  @HttpCode(200)
  buscar(@Body() dto: WaHistoricoBuscarDto) {
    return this.historico.buscar({ agentToken: dto.agentToken, oauthToken: dto.oauthToken, clientId: dto.clientId }, dto.q);
  }
}
