import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { InternalGuard } from '../internal/internal.guard';
import { WaMemoryService } from './wa-memory.service';

/** Quem fala: a instância e o telefone que o serviço do WhatsApp recebeu. Nada de escopo. */
export class WaMemoryWhoDto {
  @IsString() @Matches(/^snkia-[a-z0-9-]{1,60}$/) instance!: string;
  @IsString() @MaxLength(32) phone!: string;
}

export class WaMemoryRememberDto extends WaMemoryWhoDto {
  @IsString() @MinLength(1) @MaxLength(1000) texto!: string;
}

/** Uma lembrança é apontada só pelo id curto; o caminho é montado no portal, no escopo da pessoa. */
export class WaMemoryForgetItemDto extends WaMemoryWhoDto {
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
  constructor(private readonly mem: WaMemoryService) {}

  @Post('ler')
  @HttpCode(200)
  ler(@Body() dto: WaMemoryWhoDto) {
    return this.mem.ler(dto);
  }

  @Post('lembrar')
  @HttpCode(200)
  lembrar(@Body() dto: WaMemoryRememberDto) {
    return this.mem.lembrar(dto);
  }

  @Post('esquecer')
  @HttpCode(200)
  esquecer(@Body() dto: WaMemoryWhoDto) {
    return this.mem.esquecer(dto);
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
