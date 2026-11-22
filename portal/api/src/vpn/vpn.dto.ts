import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { VPN_TYPES, VpnType } from './vpn.types';

export class CreateVpnNetworkDto {
  @IsString() @MinLength(1) @MaxLength(60) label!: string;

  @IsIn(VPN_TYPES) type!: VpnType;

  @IsString() @MinLength(3) @MaxLength(200) gateway!: string;

  @IsArray() @ArrayMinSize(1) @IsString({ each: true }) subnets!: string[];

  @IsOptional() @IsString() @MaxLength(200) probeTarget?: string;

  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class UpdateVpnNetworkDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) label?: string;
  @IsOptional() @IsIn(VPN_TYPES) type?: VpnType;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(200) gateway?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @IsString({ each: true }) subnets?: string[];
  @IsOptional() @IsString() @MaxLength(200) probeTarget?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
