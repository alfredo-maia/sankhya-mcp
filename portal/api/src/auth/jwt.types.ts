import { Role } from '../users/user.types';

export interface JwtPayload {
  sub: string; // user id
  username: string;
  role: Role;
  /** Como a pessoa se autenticou: 'mfa' = senha + código. Token sem isso não vale. */
  amr?: 'mfa';
}

/** Usuário anexado à request após o guard. */
export interface AuthUser extends JwtPayload {}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
