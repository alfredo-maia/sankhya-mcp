export type Access = 'read' | 'write';

export const ACCESSES: Access[] = ['read', 'write'];

/**
 * Teto de acesso de um token: `read` rebaixa qualquer concessão para leitura;
 * null/undefined segue a concessão vigente. Nunca eleva.
 */
export function capAccess(access: Access, cap?: Access | null): Access {
  return cap === 'read' ? 'read' : access;
}

export interface GrantRecord {
  id: string;
  userId: string;
  clientId: string;
  access: Access;
  /** Quem concedeu. Ausente = administrador. */
  grantedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}
