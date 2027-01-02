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

/** O que a pessoa recebe na conversa neste cliente (docs/specs/221-permissao-dados-pessoais.md). Sem registro = nada. */
export interface PermissaoDados {
  dadosPessoais: boolean;
  folha: boolean;
}

export interface PermissaoDadosRecord extends PermissaoDados {
  userId: string;
  clientId: string;
  /** Concessão em que a permissão foi dada; null = entra sem concessão (Master, Administrador). Outra concessão não a herda. */
  concessaoId: string | null;
  /** Quem ligou ou desligou por último. */
  porUserId: string;
  updatedAt: string;
}
