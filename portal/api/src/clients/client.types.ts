export type ApiType = 'legacy' | 'gateway';

export const API_TYPES: ApiType[] = ['legacy', 'gateway'];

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
 * Campos de segredo por tipo de API. Guardados cifrados (cofre) na coleção
 * `client_secrets`, nunca no metadado e nunca devolvidos em claro pela API.
 */
export const SECRET_FIELDS: Record<ApiType, string[]> = {
  legacy: ['erpUser', 'erpPassword'],
  gateway: ['erpUser', 'erpPassword', 'gwClientId', 'gwClientSecret', 'gwToken'],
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
  createdAt: string;
  updatedAt: string;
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
  return { ...rec, secretFields: [...secretFields].sort() };
}
