export type Role = 'admin' | 'operador' | 'leitor';

export const ROLES: Role[] = ['admin', 'operador', 'leitor'];

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as string[]).includes(v);
}

/** Registro persistido (inclui o hash da senha — nunca sai da API). */
export interface UserRecord {
  id: string;
  username: string;
  name: string;
  email?: string;
  role: Role;
  passwordHash: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Visão pública de um usuário (sem segredo). */
export interface UserPublic {
  id: string;
  username: string;
  name: string;
  email?: string;
  role: Role;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export function toPublic(u: UserRecord): UserPublic {
  const { passwordHash: _omit, ...pub } = u;
  return pub;
}
