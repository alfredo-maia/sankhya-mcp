import { Type } from 'class-transformer';
import {
  ValidateIf,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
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
  Max,
  MaxLength,
  Min,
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

import { isSafeImageDataUrl, usableColor } from './branding/branding';

@ValidatorConstraint({ name: 'safeImage' })
class SafeImageConstraint implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return v === null || (typeof v === 'string' && isSafeImageDataUrl(v));
  }
  defaultMessage() {
    return 'imagem inválida (PNG, JPEG, WebP, GIF ou ICO, até 300 KB; SVG não é aceito)';
  }
}

@ValidatorConstraint({ name: 'readableColor' })
class ReadableColorConstraint implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return v === null || (typeof v === 'string' && usableColor(v) !== null);
  }
  defaultMessage() {
    return 'cor inválida ou sem contraste com texto branco (use #rrggbb mais escura)';
  }
}

export class BrandingDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) displayName?: string | null;
  @IsOptional() @Validate(ReadableColorConstraint) primaryColor?: string | null;
  @IsOptional() @MaxLength(420_000) @Validate(SafeImageConstraint) logoDataUrl?: string | null;
  @IsOptional() @MaxLength(420_000) @Validate(SafeImageConstraint) iconDataUrl?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(400) source?: string | null;
}

export class SuggestBrandingDto {
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(400) website?: string;
}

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

// ─── Features opt-in por empresa (contrato compartilhado c/ frontend e gateway) ───

export class FeatureLimitsDto {
  @IsOptional() @IsInt() @Min(0) retentionDays?: number | null;
  @IsOptional() @IsInt() @Min(0) briefingMaxChars?: number | null;
  @IsOptional() @IsInt() @Min(0) recallLimit?: number | null;
}

export class MemoryFeatureDto {
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsBoolean() capture?: boolean;
  @IsOptional() @IsBoolean() team?: boolean;
  @IsOptional() @IsBoolean() briefing?: boolean;
  @IsOptional() @ValidateNested() @Type(() => FeatureLimitsDto)
  limits?: FeatureLimitsDto | null;
}

export class KnowledgeBaseFeatureDto {
  @IsBoolean() enabled!: boolean;
}

export class WhatsappFeatureDto {
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1000) maxPerDay?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true })
  @Matches(/^[A-Za-z0-9_]{2,40}\*?$/, { each: true, message: 'tabela inválida (ex.: TSIUSU ou TFP*)' })
  blockedTables?: string[] | null;
  @IsOptional() @IsInt() @Min(1) @Max(90) loginValidityDays?: number | null;
  @IsOptional() @IsBoolean() memoria?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(365) memoriaDias?: number | null;
  @IsOptional() @IsBoolean() graficos?: boolean;
}

export class SecurityFeatureDto {
  @IsOptional() @IsInt() @Min(1) @Max(24) sessionHours?: number | null;
  @IsOptional() @IsBoolean() oauthOnly?: boolean;
  @IsOptional() @IsBoolean() erpPermissions?: boolean;
  @IsOptional() @IsIn(['desligada', 'observar', 'aplicar']) centralCertificacao?: 'desligada' | 'observar' | 'aplicar';
  @IsOptional() @IsIn(['desligada', 'observar']) dadosPessoais?: 'desligada' | 'observar';
  @IsOptional() @IsBoolean() mascararDados?: boolean;
  @IsOptional() @IsBoolean() bloquearSensiveis?: boolean;
  @IsOptional() @IsBoolean() protegerSegredos?: boolean;
}

export class FeaturesDto {
  @IsOptional() @ValidateNested() @Type(() => KnowledgeBaseFeatureDto)
  knowledgeBase?: KnowledgeBaseFeatureDto | null;
  @IsOptional() @ValidateNested() @Type(() => MemoryFeatureDto)
  memory?: MemoryFeatureDto | null;
  @IsOptional() @ValidateNested() @Type(() => WhatsappFeatureDto)
  whatsapp?: WhatsappFeatureDto | null;
  @IsOptional() @ValidateNested() @Type(() => SecurityFeatureDto)
  security?: SecurityFeatureDto | null;
}

// ─── Glossário da empresa (definições de negócio para todos os usuários) ───
// Aqui só o formato e um teto para o texto bruto; os limites exatos (termo 60, definição 500,
// total 6000) e o saneamento valem depois da limpeza (clients/glossario.ts).
export class GlossarioItemDto {
  @IsString() @MaxLength(120) termo!: string;
  @IsString() @MaxLength(1000) definicao!: string;
}

const URL_OPTS = { require_tld: false, require_protocol: true } as const;

export class CreateClientDto {
  /** Só o administrador envia. */
  @IsOptional() @IsBoolean() especial?: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  environment!: string;

  // no modo gateway o ERP não tem URL própria (o serviço grava o endereço do Gateway)
  @ValidateIf((o) => o.apiType !== 'gateway' || o.baseUrl !== undefined)
  @IsUrl(URL_OPTS)
  @MaxLength(400)
  baseUrl?: string;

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

  // features opt-in por empresa; nulo/ausente = tudo desligado
  @IsOptional() @ValidateNested() @Type(() => FeaturesDto)
  features?: FeaturesDto | null;

  // glossário da empresa: ausente mantém; null ou [] limpa
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsArray() @ArrayMaxSize(40)
  @ValidateNested({ each: true }) @Type(() => GlossarioItemDto)
  glossario?: GlossarioItemDto[] | null;

  // segredos (obrigatoriedade validada no serviço conforme apiType)

  // site, identidade visual e WhatsApp da empresa (ausente mantém; null limpa)
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(400)
  website?: string | null;
  @IsOptional() @ValidateNested() @Type(() => BrandingDto)
  branding?: BrandingDto | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(30)
  whatsappNumber?: string | null;

  // usuário e senha do ERP: só nos modos com login legado (no gateway age o usuário de integração)
  @ValidateIf((o) => o.apiType !== 'gateway' || o.erpUser !== undefined) @IsString() @MaxLength(200) erpUser?: string;
  @ValidateIf((o) => o.apiType !== 'gateway' || o.erpPassword !== undefined) @IsString() @MaxLength(400) erpPassword?: string;

  @IsOptional() @IsString() @MaxLength(400) gwClientId?: string;
  @IsOptional() @IsString() @MaxLength(400) gwClientSecret?: string;
  @IsOptional() @IsString() @MaxLength(2000) gwToken?: string;
}

export class UpdateClientDto {
  // `updatedAt` de quando a tela abriu: se o cliente mudou desde então, a edição é recusada (409)
  @IsOptional() @IsString() @MaxLength(40) versao?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) environment?: string;
  @IsOptional() @IsUrl(URL_OPTS) @MaxLength(400) baseUrl?: string;
  @IsOptional() @IsIn(API_TYPES) apiType?: ApiType;
  // banco do ERP: ausente mantém, null limpa
  @IsOptional() @IsIn(DATABASE_TYPES) databaseType?: DatabaseType | null;
  /** Só o administrador envia. */
  @IsOptional() @IsBoolean() especial?: boolean;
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

  // features opt-in por empresa; ausente mantém, null limpa (tudo desligado)
  @IsOptional() @ValidateNested() @Type(() => FeaturesDto)
  features?: FeaturesDto | null;

  // glossário da empresa: ausente mantém; null ou [] limpa
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsArray() @ArrayMaxSize(40)
  @ValidateNested({ each: true }) @Type(() => GlossarioItemDto)
  glossario?: GlossarioItemDto[] | null;

  // site, identidade visual e WhatsApp da empresa (ausente mantém; null limpa)
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(400)
  website?: string | null;
  @IsOptional() @ValidateNested() @Type(() => BrandingDto)
  branding?: BrandingDto | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(30)
  whatsappNumber?: string | null;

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
