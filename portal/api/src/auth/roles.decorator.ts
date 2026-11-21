import { SetMetadata } from '@nestjs/common';
import { Role } from '../users/user.types';

export const ROLES_KEY = 'roles';

/** Restringe a rota aos papéis informados (usar junto do RolesGuard). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
