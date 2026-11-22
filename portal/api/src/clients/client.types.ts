export type ApiType = 'legacy' | 'gateway';

export const API_TYPES: ApiType[] = ['legacy', 'gateway'];

export function isApiType(v: unknown): v is ApiType {
  return typeof v === 'string' && (API_TYPES as string[]).includes(v);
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
  active: boolean;
  /** Rede VPN (FK em vpn_networks) necessária p/ alcançar um baseUrl LAN. */
  vpnNetworkId?: string | null;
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
