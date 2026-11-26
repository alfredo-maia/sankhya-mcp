import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  ApiType,
  API_TYPES,
  ClusterInvalidation,
  CLUSTER_INVALIDATIONS,
  DatabaseType,
  DATABASE_TYPES,
  WriteStrategy,
  WRITE_STRATEGIES,
} from './client.types';

// IDBTNACAO do botão do relay: inteiro positivo, ou vazio (desliga o relay).
const RELAY_ACTION_ID = /^([1-9][0-9]*)?$/;
// IDs do ativador: inteiro positivo em texto.
const POSITIVE_INT = /^[1-9][0-9]*$/;

export class ActivatorDto {
  @IsString() @Matches(POSITIVE_INT) actionId!: string;
  @IsString() @Matches(POSITIVE_INT) moduleId!: string;
  @IsOptional() @IsString() @MaxLength(60) masterEntity?: string;
  @IsOptional() @IsString() @MaxLength(300) resourceId?: string;
  @IsBoolean() cluster!: boolean;
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsInt() @IsIn([1, 2]) attempts?: 1 | 2;
  // Normalmente preenchido via REGISTER (write-back); aceito aqui para edição.
  @IsOptional() @IsArray() @ArrayMaxSize(64)
  @IsString({ each: true }) @MaxLength(64, { each: true })
  expectedNodes?: string[];
  @IsOptional() @IsIn(CLUSTER_INVALIDATIONS)
  clusterInvalidation?: ClusterInvalidation;
}

const URL_OPTS = { require_tld: false, require_protocol: true } as const;

export class CreateClientDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  environment!: string;

  @IsUrl(URL_OPTS)
  @MaxLength(400)
  baseUrl!: string;

  @IsIn(API_TYPES)
  apiType!: ApiType;

  // banco do ERP (dialeto das escritas DMEXE); opcional
  @IsOptional() @IsIn(DATABASE_TYPES) databaseType?: DatabaseType;

  // rede VPN opcional (FK em vpn_networks) p/ baseUrl em LAN
  @IsOptional() @IsString() @MaxLength(64) vpnNetworkId?: string;

  // relay de escrita de dicionário (McpRelayAction); ambos opcionais
  @IsOptional() @IsString() @MaxLength(18) @Matches(RELAY_ACTION_ID)
  relayActionId?: string;
  @IsOptional() @IsIn(WRITE_STRATEGIES) writeStrategy?: WriteStrategy;

  // ativador de eventos (cache); nulo/ausente = sem ativador
  @IsOptional() @ValidateNested() @Type(() => ActivatorDto)
  activator?: ActivatorDto;

  // segredos (obrigatoriedade validada no serviço conforme apiType)
  @IsString() @MaxLength(200) erpUser!: string;
  @IsString() @MaxLength(400) erpPassword!: string;

  @IsOptional() @IsString() @MaxLength(400) gwClientId?: string;
  @IsOptional() @IsString() @MaxLength(400) gwClientSecret?: string;
  @IsOptional() @IsString() @MaxLength(2000) gwToken?: string;
}

export class UpdateClientDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) environment?: string;
  @IsOptional() @IsUrl(URL_OPTS) @MaxLength(400) baseUrl?: string;
  @IsOptional() @IsIn(API_TYPES) apiType?: ApiType;
  // banco do ERP: ausente mantém, null limpa
  @IsOptional() @IsIn(DATABASE_TYPES) databaseType?: DatabaseType | null;
  @IsOptional() @IsBoolean() active?: boolean;
  // rede VPN: string vazia desvincula; ausente mantém
  @IsOptional() @IsString() @MaxLength(64) vpnNetworkId?: string;

  // relay: string vazia desliga; ausente mantém
  @IsOptional() @IsString() @MaxLength(18) @Matches(RELAY_ACTION_ID)
  relayActionId?: string;
  @IsOptional() @IsIn(WRITE_STRATEGIES) writeStrategy?: WriteStrategy;

  // ativador de eventos (cache); ausente mantém, null desliga
  @IsOptional() @ValidateNested() @Type(() => ActivatorDto)
  activator?: ActivatorDto | null;

  // rotação de segredos (todos opcionais; só os enviados são regravados)
  @IsOptional() @IsString() @MaxLength(200) erpUser?: string;
  @IsOptional() @IsString() @MaxLength(400) erpPassword?: string;
  @IsOptional() @IsString() @MaxLength(400) gwClientId?: string;
  @IsOptional() @IsString() @MaxLength(400) gwClientSecret?: string;
  @IsOptional() @IsString() @MaxLength(2000) gwToken?: string;
}

// Localizar um Botão de Ação do projeto no ERP (McpRelayAction / ModuleActivationAction).
// Usa clientId (credenciais salvas) OU baseUrl+usuário+senha informados no formulário.
export class LocateButtonDto {
  @IsIn(['McpRelayAction', 'ModuleActivationAction']) className!: string;
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @IsUrl({ require_tld: false, require_protocol: true }) @MaxLength(400) baseUrl?: string;
  @IsOptional() @IsString() @MaxLength(200) erpUser?: string;
  @IsOptional() @IsString() @MaxLength(400) erpPassword?: string;
}
