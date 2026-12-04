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
  /** 2FA (TOTP): segredo cifrado no cofre; ausente = ainda não configurado. */
  totpSecretEnc?: string | null;
  /** Segredo gerado na configuração, aguardando o primeiro código. */
  totpPendingEnc?: string | null;
  totpEnabledAt?: string | null;
  /** Último passo de 30 s aceito (o mesmo código não vale duas vezes). */
  totpLastStep?: number | null;
  /** Códigos de recuperação (hash scrypt), cada um vale uma vez. */
  recoveryHashes?: string[] | null;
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
  /** 2FA configurado. */
  mfaEnabled: boolean;
  /** Códigos de recuperação ainda não usados. */
  recoveryLeft: number;
}

export function toPublic(u: UserRecord): UserPublic {
  const {
    passwordHash: _p,
    totpSecretEnc: _s,
    totpPendingEnc: _pe,
    totpEnabledAt: _e,
    totpLastStep: _l,
    recoveryHashes: _r,
    ...pub
  } = u;
  return { ...pub, mfaEnabled: !!u.totpSecretEnc, recoveryLeft: u.recoveryHashes?.length ?? 0 };
}
