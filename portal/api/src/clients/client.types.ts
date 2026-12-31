import type { GlossarioItem } from './glossario';

/**
 * Modo de acesso ao ERP.
 * - legacy: login MobileLoginSP (usuário e senha), sessão JSESSIONID.
 * - legacy_token: o mesmo login legado, com o token do API Gateway anexado
 *   quando o ERP exige (a antiga "Opção C"; era o apiType 'gateway' até a #140).
 * - gateway: só o API Gateway da Sankhya (OAuth client_credentials + X-Token),
 *   sem URL do ERP, usuário ou senha; quem age é o usuário de integração.
 */
export type ApiType = 'legacy' | 'legacy_token' | 'gateway';

export const API_TYPES: ApiType[] = ['legacy', 'legacy_token', 'gateway'];

/** Endereço fixo do API Gateway: no modo gateway o ERP não tem URL própria. */
export const GATEWAY_BASE_URL = 'https://api.sankhya.com.br';

/** Modos que fazem login legado (precisam de URL do ERP, usuário e senha). */
export function usesLegacyLogin(t: ApiType | string | null | undefined): boolean {
  return t !== 'gateway';
}

export function isApiType(v: unknown): v is ApiType {
  return typeof v === 'string' && (API_TYPES as string[]).includes(v);
}

/**
 * Heurística de "ambiente de produção" a partir do rótulo livre `environment`.
 * Mesma régua de produção usada pelo MCP para marcar escritas com aviso de
 * produção.
 */
export function isProductionEnv(environment: string | null | undefined): boolean {
  return /produ[cç][aã]o|production|prod\b/i.test(String(environment || ''));
}

/**
 * Banco do ERP do cliente. Vira SANKHYA_DB_TYPE no MCP: as escritas DMEXE
 * (botão, evento, JAR) montam SQL no dialeto certo e recusam sem ele.
 */
export type DatabaseType = 'oracle' | 'sqlserver';

export const DATABASE_TYPES: DatabaseType[] = ['oracle', 'sqlserver'];

export function isDatabaseType(v: unknown): v is DatabaseType {
  return typeof v === 'string' && (DATABASE_TYPES as string[]).includes(v);
}

/**
 * Estratégia de escrita de dicionário do MCP (ddl via relay interno vs direto).
 * Espelha SANKHYA_WRITE_STRATEGY lido por core/relay.js.
 */
export type WriteStrategy = 'auto' | 'relay' | 'direct';

export const WRITE_STRATEGIES: WriteStrategy[] = ['auto', 'relay', 'direct'];

export function isWriteStrategy(v: unknown): v is WriteStrategy {
  return typeof v === 'string' && (WRITE_STRATEGIES as string[]).includes(v);
}

/**
 * Estratégia de invalidação de cache em cluster no upload gerenciado:
 * 'activate' = handshake ACTIVATE por nó (precisa de registro por nó / VPN);
 * 'internal' = fan-out interno (INVALIDATE_CLUSTER) a partir do nó atendente, sem VPN
 * (exige ativador 1.5.0+ e credencial de serviço via -Ddm.mcp.nodeauth.* nos nós).
 */
export type ClusterInvalidation = 'activate' | 'internal';

export const CLUSTER_INVALIDATIONS: ClusterInvalidation[] = ['activate', 'internal'];

export function isClusterInvalidation(v: unknown): v is ClusterInvalidation {
  return typeof v === 'string' && (CLUSTER_INVALIDATIONS as string[]).includes(v);
}

/**
 * Config do ativador de eventos (ModuleActivationAction): confere carga de
 * módulos Java e limpa o cache de eventos (REGISTER/ACTIVATE/RESET_EVENTS).
 * É montado como profiles[clientId] no documento lido por core/activation-config.js.
 * `expectedNodes` é preenchido pelo retorno do REGISTER (write-back), não digitado.
 */
export interface ActivatorConfig {
  /** IDBTNACAO do botão do ModuleActivationAction neste ERP. */
  actionId: string;
  /** CODMODULO do módulo que hospeda o ativador. */
  moduleId: string;
  /** Entidade mestre do botão (ex.: DMEXE ou ModuloAdicional). */
  masterEntity: string;
  resourceId?: string | null;
  cluster: boolean;
  enabled: boolean;
  /** Tentativas de ativação (1 ou 2; default 2). */
  attempts?: 1 | 2;
  /** Nós do cluster descobertos pelo REGISTER. */
  expectedNodes: string[];
  /** Como o upload gerenciado invalida o cache no cluster (default 'activate'). */
  clusterInvalidation?: ClusterInvalidation;
}

/**
 * Limites numéricos opcionais da feature de memória. Ausente/null = sem limite
 * (o consumidor aplica seu próprio default). Espelha o contrato do frontend/gateway.
 */
export interface FeatureLimits {
  /** Retenção de memórias em dias. null = sem limite. */
  retentionDays?: number | null;
  /** Tamanho máximo do briefing em caracteres. null = sem limite. */
  briefingMaxChars?: number | null;
  /** Quantidade máxima de itens no recall. null = sem limite. */
  recallLimit?: number | null;
}

/**
 * Feature de memória: liga/desliga geral (`enabled`) e sub-flags opcionais
 * (`capture`/`team`/`briefing`), mais `limits`. Ausente/null = desligada.
 */
export interface MemoryFeature {
  enabled: boolean;
  capture?: boolean;
  team?: boolean;
  briefing?: boolean;
  limits?: FeatureLimits | null;
}

/** Feature de base de conhecimento (ajuda + developer + comunidade). */
export interface KnowledgeBaseFeature {
  enabled: boolean;
}

/** Assistente no WhatsApp (reativo, só leitura): no número da empresa ou no do próprio usuário. */
export interface WhatsappFeature {
  enabled: boolean;
  /** Perguntas por dia por usuário. null/ausente = padrão do serviço (60). */
  maxPerDay?: number | null;
  /**
   * Tabelas que o assistente NÃO pode consultar ("TFP*" = prefixo). null/ausente =
   * padrão (WHATSAPP_DEFAULT_BLOCKED_TABLES); [] = nenhuma bloqueada.
   */
  blockedTables?: string[] | null;
  /**
   * Dias que vale o login feito pelo link do WhatsApp (usuário do Sankhya confirmado).
   * Depois disso o assistente manda um link novo. null/ausente = padrão (7).
   */
  loginValidityDays?: number | null;
  /**
   * Memória de longo prazo do assistente (preferências e contexto de trabalho), separada por
   * empresa + número do WhatsApp + pessoa. Opt-in: ausente/false = desligada.
   */
  memoria?: boolean;
  /** Dias que cada lembrança vale. null/ausente = padrão (90), entre 1 e 365. */
  memoriaDias?: number | null;
  /** Relatórios em imagem e PDF pelo WhatsApp (mge_relatorio_gerar). Opt-in: ausente/false = desligado. */
  graficos?: boolean;
}

export const DEFAULT_WA_MEMORY_DAYS = 90;
export const MAX_WA_MEMORY_DAYS = 365;

/** Dias de validade da memória do WhatsApp na empresa (padrão 90, entre 1 e 365). */
export function waMemoryDaysOf(features: FeaturesConfig | null | undefined): number {
  const d = features?.whatsapp?.memoriaDias;
  if (typeof d !== 'number' || !Number.isFinite(d)) return DEFAULT_WA_MEMORY_DAYS;
  return Math.min(MAX_WA_MEMORY_DAYS, Math.max(1, Math.floor(d)));
}

export const DEFAULT_WA_LOGIN_DAYS = 7;
export const MAX_WA_LOGIN_DAYS = 90;

/** Dias de validade do login do WhatsApp na empresa (padrão 7, entre 1 e 90). */
export function waLoginDaysOf(features: FeaturesConfig | null | undefined): number {
  const d = features?.whatsapp?.loginValidityDays;
  if (typeof d !== 'number' || !Number.isFinite(d)) return DEFAULT_WA_LOGIN_DAYS;
  return Math.min(MAX_WA_LOGIN_DAYS, Math.max(1, Math.floor(d)));
}

/** Dados sensíveis bloqueados por padrão no WhatsApp: usuários, folha, contas bancárias, parâmetros. */
export const WHATSAPP_DEFAULT_BLOCKED_TABLES = ['TSIUSU', 'TFP*', 'TSICTA', 'TSIPAR'];

/** Segurança de acesso por empresa. */
export interface SecurityFeature {
  /** Duração máxima da sessão de agente por login (OAuth), em horas. null/ausente = padrão (12). */
  sessionHours?: number | null;
  /** true = só aceita agentes conectados por login (OAuth); tokens fixos smcp_ são recusados. */
  oauthOnly?: boolean;
  /**
   * Trava de permissões do Sankhya no MCP normal (core/perm-guard.js): só `false` desliga;
   * ausente = ligada. O canal WhatsApp aplica a trava sempre, seja qual for este valor.
   */
  erpPermissions?: boolean;
  /**
   * Central de Certificações (regras de linha do Sankhya, issue #161). 'observar' = o gateway anota na
   * auditoria o que seria filtrado, sem mudar a resposta. Ausente = desligada.
   */
  centralCertificacao?: 'observar' | 'aplicar';
  /** Medição de dados pessoais entregues à IA (docs/lgpd.md): só conta, não muda a resposta. Ausente = desligada. */
  dadosPessoais?: 'observar';
  /** Troca CPF, telefone, e-mail, endereço e salário por [protegido] para todos os agentes. Ausente = desligada. */
  mascararDados?: true;
  /** Não entrega dado sensível (saúde, sindicato, raça, religião, biometria, política). Ausente = desligado. */
  bloquearSensiveis?: true;
  /** `false` = senhas, tokens e chaves guardados no ERP podem chegar à IA. Só o Master muda. Ausente = protegidos. */
  protegerSegredos?: false;
}

/** Opções de proteção de dados a gravar: campo ausente no pedido mantém o que estava. */
export function opcoesDeDados(
  novo: { dadosPessoais?: string; mascararDados?: boolean; bloquearSensiveis?: boolean; protegerSegredos?: boolean },
  antes: SecurityFeature | null | undefined,
): Pick<SecurityFeature, 'dadosPessoais' | 'mascararDados' | 'bloquearSensiveis' | 'protegerSegredos'> {
  return {
    ...((novo.dadosPessoais ?? antes?.dadosPessoais) === 'observar' ? { dadosPessoais: 'observar' as const } : {}),
    ...((novo.mascararDados ?? antes?.mascararDados) === true ? { mascararDados: true as const } : {}),
    ...((novo.bloquearSensiveis ?? antes?.bloquearSensiveis) === true ? { bloquearSensiveis: true as const } : {}),
    ...((novo.protegerSegredos ?? antes?.protegerSegredos) === false ? { protegerSegredos: false as const } : {}),
  };
}

/** Senhas, tokens e chaves do ERP escondidos da IA? Só `false` gravado desliga. */
export const segredosProtegidos = (f: FeaturesConfig | null | undefined): boolean => f?.security?.protegerSegredos !== false;

export const DEFAULT_SESSION_HOURS = 12;
export const MAX_SESSION_HOURS = 24;

/** Horas de sessão efetivas da empresa (padrão 12, entre 1 e 24). */
export function sessionHoursOf(features: FeaturesConfig | null | undefined): number {
  const h = features?.security?.sessionHours;
  if (typeof h !== 'number' || !Number.isFinite(h)) return DEFAULT_SESSION_HOURS;
  return Math.min(MAX_SESSION_HOURS, Math.max(1, Math.floor(h)));
}

/** true quando a sessão de login (OAuth) já passou do prazo desta empresa. */
export function sessionExpiredFor(
  sessionStartedAt: string | null,
  features: FeaturesConfig | null,
  now = Date.now(),
): boolean {
  if (!sessionStartedAt) return false;
  const start = Date.parse(sessionStartedAt);
  if (!Number.isFinite(start)) return false;
  return now - start >= sessionHoursOf(features) * 3_600_000;
}

/**
 * Opt-in por empresa de features do produto. Ausente/null em `ClientRecord`
 * = tudo desligado. Persistido como JSONB genérico (sem migração). Os nomes
 * dos campos são contrato compartilhado com o frontend e o gateway.
 */
export interface FeaturesConfig {
  knowledgeBase?: KnowledgeBaseFeature | null;
  memory?: MemoryFeature | null;
  whatsapp?: WhatsappFeature | null;
  security?: SecurityFeature | null;
}

/**
 * Campos de segredo por tipo de API. Guardados cifrados (cofre) na coleção
 * `client_secrets`, nunca no metadado e nunca devolvidos em claro pela API.
 */
export const SECRET_FIELDS: Record<ApiType, string[]> = {
  legacy: ['erpUser', 'erpPassword'],
  legacy_token: ['erpUser', 'erpPassword', 'gwClientId', 'gwClientSecret', 'gwToken'],
  gateway: ['gwClientId', 'gwClientSecret', 'gwToken'],
};

/** Metadado persistido do cliente/ambiente (sem segredos). */
export interface ClientRecord {
  id: string;
  name: string;
  environment: string;
  baseUrl: string;
  apiType: ApiType;
  /** Banco do ERP (oracle/sqlserver). null = não informado (escrita DMEXE recusa). */
  databaseType?: DatabaseType | null;
  active: boolean;
  /** Rede VPN (FK em vpn_networks) necessária p/ alcançar um baseUrl LAN. */
  vpnNetworkId?: string | null;
  /**
   * Relay de escrita de dicionário (McpRelayAction): IDBTNACAO do botão do relay
   * neste ERP. Vira SANKHYA_RELAY_ACTION_ID na env do MCP. null = sem relay.
   */
  relayActionId?: string | null;
  /** Estratégia de escrita: vira SANKHYA_WRITE_STRATEGY. null = default (auto). */
  writeStrategy?: WriteStrategy | null;
  /** Ativador de eventos (cache). null = não cadastrado. */
  activator?: ActivatorConfig | null;
  /** Opt-in de features por empresa. null = tudo desligado. */
  features?: FeaturesConfig | null;
  /** Site da empresa (fonte da sugestão de identidade visual). */
  website?: string | null;
  /** Identidade visual da página da empresa (salva no portal). */
  branding?: ClientBranding | null;
  /** Endereço curto da página da empresa (/?empresa=<slug>). */
  slug?: string | null;
  /** Número de WhatsApp da empresa (responde aos usuários dela), com DDI. */
  whatsappNumber?: string | null;
  /** Glossário da empresa (definições de negócio para todos os usuários). null = sem glossário. */
  glossario?: GlossarioItem[] | null;
  /** Quem cadastrou. Ausente = administrador. */
  createdBy?: string | null;
  /** Cliente especial: só o administrador vê e usa (docs/specs/213-cliente-especial.md). */
  especial?: boolean;
  /** O endereço foi definido por um gerente: é conferido toda vez que a senha sai (ver destino.ts). */
  destinoDoGerente?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientBranding {
  displayName: string | null;
  primaryColor: string | null;
  logoDataUrl: string | null;
  iconDataUrl: string | null;
  source: string | null;
  updatedAt: string;
}

/** "Social Distribuidora — Produção" → "social-distribuidora-producao". */
export function slugify(v: string): string {
  return v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'empresa';
}

/** Blobs cifrados por cliente (coleção separada). */
export interface ClientSecretRecord {
  clientId: string;
  fields: Record<string, string>; // key -> blob 'v1:...'
  updatedAt: string;
}

/** Visão pública: metadado + quais segredos existem (só as chaves). */
export interface ClientPublic extends ClientRecord {
  secretFields: string[];
}

export function toClientPublic(
  rec: ClientRecord,
  secretFields: string[],
): ClientPublic {
  const { destinoDoGerente: _interno, ...resto } = rec;
  return { ...resto, secretFields: [...secretFields].sort() };
}
