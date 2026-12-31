import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AGENT_TUNNEL_STATES, AgentTunnelState, VPN_TYPES, VpnType } from './vpn.types';

// A rede interna (subnets) é opcional: as rotas vêm do FortiGate. A senha é só
// de escrita: vazia na edição = manter a salva.
export class CreateVpnNetworkDto {
  @IsString() @MinLength(1) @MaxLength(60) label!: string;

  @IsIn(VPN_TYPES) type!: VpnType;

  @IsString() @MinLength(3) @MaxLength(200) gateway!: string;

  @IsOptional() @IsArray() @IsString({ each: true }) subnets?: string[];

  @IsOptional() @IsString() @MaxLength(200) probeTarget?: string;

  @IsOptional() @IsString() @MaxLength(500) notes?: string;

  @IsOptional() @IsString() @MaxLength(120) username?: string;

  @IsOptional() @IsString() @MaxLength(200) password?: string;

  @IsOptional() @IsString() @MaxLength(120) trustedCert?: string;
}

export class UpdateVpnNetworkDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) label?: string;
  @IsOptional() @IsIn(VPN_TYPES) type?: VpnType;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(200) gateway?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) subnets?: string[];
  @IsOptional() @IsString() @MaxLength(200) probeTarget?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @MaxLength(120) username?: string;
  @IsOptional() @IsString() @MaxLength(200) password?: string;
  @IsOptional() @IsString() @MaxLength(120) trustedCert?: string;
}

/** Aprovação da VPN de um gerente: vale para a versão (`updatedAt`) que o administrador viu. */
export class AprovarVpnDto {
  @IsString() @MinLength(1) @MaxLength(40) versao!: string;
}

/** Relato do vpn-agent (API interna). */
export class VpnAgentReportDto {
  @IsString() @MinLength(1) @MaxLength(64) networkId!: string;
  @IsIn(AGENT_TUNNEL_STATES) state!: AgentTunnelState;
  @IsOptional() @IsString() @MaxLength(500) lastError?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) routes?: string[];
  @IsOptional() @IsString() @MaxLength(40) connectedAt?: string | null;
}

/** MCP: status da VPN de um cliente (API interna). */
export class VpnClientStatusDto {
  @IsString() @MinLength(1) @MaxLength(64) clientId!: string;
}
