import { Role } from '../users/user.types';

export interface JwtPayload {
  sub: string; // user id
  username: string;
  role: Role;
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
