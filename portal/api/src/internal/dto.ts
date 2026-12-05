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

  // Cliente escolhido na sessão (selecionar_cliente). Obrigatório quando o token
  // é de escopo amplo; para token fixo, se vier, precisa bater com o alvo do token.
  @IsOptional()
  @IsString()
  @IsUUID()
  clientId?: string;
}

/** Lista os clientes que a identidade (token de agente OU OAuth) pode acessar. */
export class MyClientsDto {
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

/** Conferência periódica da credencial de uma sessão aberta no gateway. */
export class CheckDto extends MyClientsDto {
  /** IP público de quem chamou o gateway (primeiro X-Forwarded-For); ausente = rede interna. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  clientIp?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  userAgent?: string;
}
