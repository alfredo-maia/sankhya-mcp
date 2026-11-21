export interface AgentTokenRecord {
  id: string;
  userId: string;
  name: string;
  secretHash: string;
  /** Restrição opcional a um subconjunto de clientes (null = todos os concedidos). */
  clientIds: string[] | null;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Visão pública (sem o hash do segredo). */
export interface AgentTokenPublic {
  id: string;
  userId: string;
  name: string;
  clientIds: string[] | null;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export function toTokenPublic(t: AgentTokenRecord): AgentTokenPublic {
  const { secretHash: _omit, ...pub } = t;
  return pub;
}
