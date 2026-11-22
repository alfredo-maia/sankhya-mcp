import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  ApiType,
  API_TYPES,
  WriteStrategy,
  WRITE_STRATEGIES,
} from './client.types';

// IDBTNACAO do botão do relay: inteiro positivo, ou vazio (desliga o relay).
const RELAY_ACTION_ID = /^([1-9][0-9]*)?$/;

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

  // rede VPN opcional (FK em vpn_networks) p/ baseUrl em LAN
  @IsOptional() @IsString() @MaxLength(64) vpnNetworkId?: string;

  // relay de escrita de dicionário (McpRelayAction); ambos opcionais
  @IsOptional() @IsString() @MaxLength(18) @Matches(RELAY_ACTION_ID)
  relayActionId?: string;
  @IsOptional() @IsIn(WRITE_STRATEGIES) writeStrategy?: WriteStrategy;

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
  @IsOptional() @IsBoolean() active?: boolean;
  // rede VPN: string vazia desvincula; ausente mantém
  @IsOptional() @IsString() @MaxLength(64) vpnNetworkId?: string;

  // relay: string vazia desliga; ausente mantém
  @IsOptional() @IsString() @MaxLength(18) @Matches(RELAY_ACTION_ID)
  relayActionId?: string;
  @IsOptional() @IsIn(WRITE_STRATEGIES) writeStrategy?: WriteStrategy;

  // rotação de segredos (todos opcionais; só os enviados são regravados)
  @IsOptional() @IsString() @MaxLength(200) erpUser?: string;
  @IsOptional() @IsString() @MaxLength(400) erpPassword?: string;
  @IsOptional() @IsString() @MaxLength(400) gwClientId?: string;
  @IsOptional() @IsString() @MaxLength(400) gwClientSecret?: string;
  @IsOptional() @IsString() @MaxLength(2000) gwToken?: string;
}
