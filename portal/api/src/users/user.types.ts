/** Na tela: `admin` é Master e `gerente` é Administrador (docs/specs/215-perfil-master.md). */
export type Role = 'admin' | 'gerente' | 'operador' | 'leitor';

export const ROLES: Role[] = ['admin', 'gerente', 'operador', 'leitor'];

/** Posição na hierarquia da empresa (quem vê a auditoria de quem). */
export type Cargo = 'diretor' | 'gerente' | 'supervisor' | 'usuario';
export const CARGOS: Cargo[] = ['diretor', 'gerente', 'supervisor', 'usuario'];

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
  /** Telefone do WhatsApp, com DDI (5562991230496). Único pela forma canônica. */
  phone?: string | null;
  /** "Permite WhatsApp": pode consultar (só leitura) pelo número da empresa. */
  whatsappAllowed?: boolean;
  cargo?: Cargo | null;
  /** Superior imediato (id de outro usuário da mesma empresa). */
  reportsTo?: string | null;
  /** Quem cadastrou. Ausente = administrador. */
  createdBy?: string | null;
  /** Quem desativou: o gerente não reativa quem o administrador desativou. */
  deactivatedBy?: string | null;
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
  phone: string | null;
  whatsappAllowed: boolean;
  cargo: Cargo | null;
  reportsTo: string | null;
  createdBy: string | null;
}

/** O que a pessoa recebe de si mesma: quem a cadastrou e o superior podem ser um Master, que só outro Master vê. */
export function toProprio(u: UserRecord): UserPublic {
  return u.role === 'admin' ? toPublic(u) : { ...toPublic(u), createdBy: null, reportsTo: null };
}

export function toPublic(u: UserRecord): UserPublic {
  const {
    passwordHash: _p,
    totpSecretEnc: _s,
    totpPendingEnc: _pe,
    totpEnabledAt: _e,
    totpLastStep: _l,
    recoveryHashes: _r,
    deactivatedBy: _d,
    ...pub
  } = u;
  return {
    ...pub,
    mfaEnabled: !!u.totpSecretEnc,
    recoveryLeft: u.recoveryHashes?.length ?? 0,
    phone: u.phone ?? null,
    whatsappAllowed: u.whatsappAllowed === true,
    cargo: u.cargo ?? null,
    reportsTo: u.reportsTo ?? null,
    createdBy: u.createdBy ?? null,
  };
}
