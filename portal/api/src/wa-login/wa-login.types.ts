import { IsString, IsUUID, MaxLength, MinLength, IsOptional, IsBoolean, Matches } from 'class-validator';
import { GlossarioItem } from '../clients/glossario';

export const WA_NUMBERS = 'wa_numbers';
export const WA_SESSIONS = 'wa_sessions';
export const WA_LOGIN_LINKS = 'wa_login_links';
/** Vínculos pessoais (instância por usuário, conversa consigo mesmo): coleção do módulo whatsapp. */
export const WA_PERSONAL_LINKS = 'whatsapp_links';

/** Prefixo da instância de um número de empresa no Evolution: snkia-n-<telefone canônico>. */
export const NUMBER_INSTANCE_PREFIX = 'snkia-n-';

/** Estado do pareamento de um número de empresa (o número em si fica no cadastro da empresa). */
export interface WaNumberRecord {
  /** Forma canônica (sem o 9 adicional). */
  phone: string;
  instance: string;
  status: 'pending' | 'connected' | 'disconnected';
  connectedAt: string | null;
  updatedAt: string;
}

/**
 * Sessão de quem conversa com o número da empresa: a empresa escolhida e o token só leitura
 * (cifrado) que vence junto com o login. Uma por pessoa.
 */
export interface WaSessionRecord {
  userId: string;
  clientId: string;
  tokenId: string;
  tokenEnc: string;
  createdAt: string;
  expiresAt: string;
}

/** Link de login enviado no WhatsApp: só o hash do id é guardado; vale uma vez e por pouco tempo. */
export interface WaLoginLinkRecord {
  idHash: string;
  userId: string;
  instance: string;
  /**
   * 'company' = número da empresa; 'personal' = conversa consigo mesmo (vínculo pessoal);
   * 'portal' = confirmação do usuário do Sankhya depois do login no portal (vale para o MCP normal).
   */
  mode: 'company' | 'personal' | 'portal';
  clientIds: string[];
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  fails: number;
}

/** Resposta ao serviço do WhatsApp sobre quem mandou a mensagem. */
export type SenderAnswer =
  | { state: 'ignore'; reason: string }
  | { state: 'login'; url: string; empresas: string[]; minutes: number }
  | {
      state: 'ok';
      token: string;
      clientId: string;
      empresa: string;
      ownerName: string;
      nomeUsu: string | null;
      maxPerDay: number | null;
      /** Memória de longo prazo ligada na empresa atendida (features.whatsapp.memoria). */
      memoria: boolean;
      /** Relatórios em imagem e PDF ligados na empresa atendida (features.whatsapp.graficos). */
      graficos: boolean;
      /** Glossário da empresa atendida (definições de negócio); [] = sem glossário. */
      glossario: GlossarioItem[];
      expiresAt: string;
    };

export class SenderDto {
  @IsString() @Matches(/^snkia-[a-z0-9-]{1,60}$/) instance!: string;
  @IsString() @MaxLength(32) phone!: string;
  /** true = a pessoa pediu para trocar de empresa (/empresa): manda sempre um link novo. */
  @IsOptional() @IsBoolean() switchCompany?: boolean;
}

export class WaLoginDto {
  @IsUUID('4') clientId!: string;
  @IsString() @MinLength(1) @MaxLength(40) login!: string;
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
}

export class PortalSankhyaLinkDto {
  /** Empresas a confirmar; vazio = todas as pendentes. */
  @IsOptional() @IsUUID('4', { each: true }) clientIds?: string[];
}
