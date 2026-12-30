import { Access } from '../grants/grant.types';

export interface AgentTokenRecord {
  id: string;
  userId: string;
  name: string;
  secretHash: string;
  /** Restrição opcional a um subconjunto de clientes (null = todos os concedidos). */
  clientIds: string[] | null;
  /** Teto de acesso: 'read' = só leitura mesmo com concessão de escrita; null = segue a concessão. */
  maxAccess?: Access | null;
  /** Uso dedicado do token. 'whatsapp' = criado pelo vínculo do assistente (tabelas protegidas). */
  purpose?: TokenPurpose | null;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export type TokenPurpose = 'whatsapp';

/** Visão pública (sem o hash do segredo). */
export interface AgentTokenPublic {
  id: string;
  userId: string;
  name: string;
  clientIds: string[] | null;
  maxAccess: Access | null;
  purpose: TokenPurpose | null;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export function toTokenPublic(t: AgentTokenRecord): AgentTokenPublic {
  const { secretHash: _omit, ...pub } = t;
  return { ...pub, maxAccess: t.maxAccess ?? null, purpose: t.purpose ?? null };
}
