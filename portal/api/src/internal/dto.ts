import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  Min,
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

/** Vínculo com o usuário do Sankhya pedido pelo MCP (recusa por falta de vínculo). */
export class SankhyaVinculoDto extends MyClientsDto {
  @IsUUID()
  clientId!: string;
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

  /** Cliente ativo da sessão aberta (reconferido a cada check). */
  @IsOptional()
  @IsUUID('all')
  clientId?: string;

  /** Acesso com que a sessão foi aberta; escrita que virou leitura derruba a sessão. */
  @IsOptional()
  @IsIn(['read', 'write'])
  access?: 'read' | 'write';
}

/** Uma chamada de ferramenta registrada pelo gateway (auditoria). */
export class ToolCallDto extends MyClientsDto {
  @IsOptional()
  @IsUUID('all')
  clientId?: string;

  @IsString()
  @MaxLength(80)
  tool!: string;

  /** Modo API Gateway: CODUSU do usuário de integração que executou a chamada. */
  @IsOptional()
  @IsInt()
  @Min(0)
  integracaoCodUsu?: number;

  @IsOptional()
  @IsObject()
  certificacao?: Record<string, unknown>;

  /** Contagem de dados pessoais por categoria (só números). */
  @IsOptional()
  @IsObject()
  dadosPessoais?: Record<string, unknown>;

  @IsIn(['ok', 'erro', 'recusa'])
  outcome!: 'ok' | 'erro' | 'recusa';

  @IsOptional()
  @IsString()
  @MaxLength(400)
  detail?: string;

  @IsOptional()
  @IsObject()
  args?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(0)
  rows?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  ms?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sessionId?: string;
}
