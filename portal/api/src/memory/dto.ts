import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/** Escopo da memória: pessoal (só o usuário) ou time (empresa). */
export type MemoryScope = 'personal' | 'team';

/**
 * Campos de identidade comuns a todos os endpoints de memória. A identidade vem
 * de um token de agente (smcp_) OU de um access token OAuth (smcpoauth_); pelo
 * menos um é obrigatório (validado no service, 401 se ausente). O `clientId` é a
 * empresa escolhida na sessão (workspace da memória).
 */
export class MemoryBaseDto {
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(400)
  agentToken?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(400)
  oauthToken?: string;

  @IsString()
  @IsUUID()
  clientId!: string;
}

export class RememberDto extends MemoryBaseDto {
  @IsOptional()
  @IsIn(['personal', 'team'])
  scope?: MemoryScope;

  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  text!: string;
}

export class RecallDto extends MemoryBaseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  query!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ForgetDto extends MemoryBaseDto {
  // `id` é o path da página devolvido por `remember`/`list`.
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  id!: string;

  @IsOptional()
  @IsIn(['personal', 'team'])
  scope?: MemoryScope;
}

export class ListDto extends MemoryBaseDto {
  @IsOptional()
  @IsIn(['personal', 'team'])
  scope?: MemoryScope;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/**
 * Captura automática de atividade (escrita pelo portal, best-effort). Grava uma
 * OBSERVAÇÃO curta e estrutural no projeto `team`. `tool` é o nome da ferramenta
 * chamada; `outcome` o resultado curto; `entities` um dicionário de escalares
 * curtos (sanitizado no service — objeto/array/string longa são DESCARTADOS).
 */
export class CaptureDto extends MemoryBaseDto {
  @IsString()
  @MaxLength(80)
  tool!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  outcome?: string;

  @IsOptional()
  @IsObject()
  entities?: Record<string, unknown>;
}

/**
 * OBSERVAÇÃO de sessão (endpoint INTERNO, best-effort). Emite uma observação no
 * projeto `atividade` da empresa (via `/hook` do ai-memory), alimentando a
 * consolidação por LLM. `sessionId` identifica a sessão do agente; `event` é o
 * nome do evento (ex.: `post-tool-use`); `tool` a ferramenta chamada; `entities`
 * um dicionário de escalares curtos (sanitizado no service).
 */
export class ObserveDto extends MemoryBaseDto {
  @IsString()
  @MaxLength(200)
  sessionId!: string;

  @IsString()
  @MaxLength(40)
  event!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  tool?: string;

  @IsOptional()
  @IsObject()
  entities?: Record<string, unknown>;
}

/**
 * Consolidação por empresa (endpoint INTERNO de manutenção). Diferente dos
 * demais, NÃO carrega token de usuário: é disparado server-side (cron/ops) com
 * o ROOT token do ai-memory. Só precisa identificar a empresa (`clientId`).
 */
export class ConsolidateDto {
  @IsString()
  @IsUUID()
  clientId!: string;
}

export class ActivityDto extends MemoryBaseDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  limit?: number;
}
export class BriefingDto extends MemoryBaseDto {
  @IsOptional()
  @IsIn(['personal', 'team'])
  scope?: MemoryScope;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100000)
  maxChars?: number;
}
