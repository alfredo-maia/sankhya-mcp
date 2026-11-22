import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ResolveDto {
  @IsString()
  @MinLength(8)
  @MaxLength(400)
  agentToken!: string;

  @IsString()
  @IsUUID()
  clientId!: string;
}

export class ResolveOAuthDto {
  @IsString()
  @MinLength(8)
  @MaxLength(400)
  oauthToken!: string;
}

/** Write-back dos nós do ativador descobertos pelo REGISTER (MCP → portal). */
export class ActivatorNodesDto {
  @IsArray()
  @ArrayMaxSize(64)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  nodes!: string[];

  // cluster descoberto pelo REGISTER (preenche "É cluster?" no cadastro).
  @IsOptional() @IsBoolean() cluster?: boolean;
}
