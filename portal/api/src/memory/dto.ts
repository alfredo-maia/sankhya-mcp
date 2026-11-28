import {
  IsIn,
  IsInt,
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
