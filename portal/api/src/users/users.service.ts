import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';
import { hashPassword, verifyPassword } from './password';
import {
  isRole,
  Role,
  toPublic,
  UserPublic,
  UserRecord,
} from './user.types';

const COLLECTION = 'users';

export interface CreateUserInput {
  username: string;
  name?: string;
  email?: string;
  role?: Role;
  password: string;
}

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly log = new Logger(UsersService.name);

  constructor(private readonly store: StoreService) {}

  /** Semeia um admin a partir do ambiente, se ainda não houver nenhum usuário. */
  async onModuleInit(): Promise<void> {
    const rows = await this.store.readAll<UserRecord>(COLLECTION);
    if (rows.length > 0) return;
    const user = process.env.PORTAL_ADMIN_USER;
    const pass = process.env.PORTAL_ADMIN_PASSWORD;
    if (!user || !pass) {
      this.log.warn(
        'Nenhum usuário cadastrado e PORTAL_ADMIN_USER/PORTAL_ADMIN_PASSWORD ausentes — defina-os para criar o admin inicial.',
      );
      return;
    }
    await this.create({
      username: user,
      name: 'Administrador',
      role: 'admin',
      password: pass,
    });
    this.log.log(`Admin inicial "${user}" criado a partir do ambiente.`);
  }

  private normUsername(username: string): string {
    return String(username ?? '').trim().toLowerCase();
  }

  async create(input: CreateUserInput): Promise<UserPublic> {
    const username = this.normUsername(input.username);
    if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
      throw new BadRequestException(
        'username inválido (use 3–64 caracteres: a-z 0-9 . _ -)',
      );
    }
    if (typeof input.password !== 'string' || input.password.length < 8) {
      throw new BadRequestException('senha deve ter ao menos 8 caracteres');
    }
    const role: Role = input.role ?? 'leitor';
    if (!isRole(role)) throw new BadRequestException('papel (role) inválido');

    const passwordHash = await hashPassword(input.password);
    const now = new Date().toISOString();
    const record: UserRecord = {
      id: randomUUID(),
      username,
      name: (input.name ?? username).trim(),
      email: input.email?.trim() || undefined,
      role,
      passwordHash,
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    return this.store.mutate<UserRecord, UserPublic>(COLLECTION, (rows) => {
      if (rows.some((r) => r.username === username)) {
        throw new ConflictException('username já existe');
      }
      return { rows: [...rows, record], result: toPublic(record) };
    });
  }

  async list(): Promise<UserPublic[]> {
    const rows = await this.store.readAll<UserRecord>(COLLECTION);
    return rows.map(toPublic);
  }

  async findById(id: string): Promise<UserRecord | undefined> {
    const rows = await this.store.readAll<UserRecord>(COLLECTION);
    return rows.find((r) => r.id === id);
  }

  async findByUsername(username: string): Promise<UserRecord | undefined> {
    const u = this.normUsername(username);
    const rows = await this.store.readAll<UserRecord>(COLLECTION);
    return rows.find((r) => r.username === u);
  }

  /** Valida credenciais; retorna o registro se baterem e o usuário estiver ativo. */
  async validateCredentials(
    username: string,
    password: string,
  ): Promise<UserRecord | null> {
    const user = await this.findByUsername(username);
    if (!user || !user.active) {
      // custo constante aproximado: ainda roda um verify para não vazar timing.
      await verifyPassword(
        password ?? '',
        'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      );
      return null;
    }
    const ok = await verifyPassword(password, user.passwordHash);
    return ok ? user : null;
  }

  async setActive(id: string, active: boolean): Promise<UserPublic> {
    return this.store.mutate<UserRecord, UserPublic>(COLLECTION, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('usuário não encontrado');
      const updated: UserRecord = {
        ...rows[idx],
        active,
        updatedAt: new Date().toISOString(),
      };
      const next = [...rows];
      next[idx] = updated;
      return { rows: next, result: toPublic(updated) };
    });
  }

  async setPassword(id: string, password: string): Promise<void> {
    if (typeof password !== 'string' || password.length < 8) {
      throw new BadRequestException('senha deve ter ao menos 8 caracteres');
    }
    const passwordHash = await hashPassword(password);
    await this.store.mutate<UserRecord, true>(COLLECTION, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('usuário não encontrado');
      const next = [...rows];
      next[idx] = {
        ...rows[idx],
        passwordHash,
        updatedAt: new Date().toISOString(),
      };
      return { rows: next, result: true };
    });
  }

  /** Altera campos de 2FA de um usuário (uso interno do AuthService). */
  async patchMfa(
    id: string,
    patch: Partial<Pick<UserRecord, 'totpSecretEnc' | 'totpPendingEnc' | 'totpEnabledAt' | 'totpLastStep' | 'recoveryHashes'>>,
  ): Promise<UserRecord> {
    return this.store.mutate<UserRecord, UserRecord>(COLLECTION, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('usuário não encontrado');
      const next = [...rows];
      next[idx] = { ...rows[idx], ...patch, updatedAt: new Date().toISOString() };
      return { rows: next, result: next[idx] };
    });
  }

  /** Apaga o 2FA: no próximo login a pessoa configura de novo. */
  async resetMfa(id: string): Promise<UserPublic> {
    const u = await this.patchMfa(id, {
      totpSecretEnc: null,
      totpPendingEnc: null,
      totpEnabledAt: null,
      totpLastStep: null,
      recoveryHashes: null,
    });
    return toPublic(u);
  }

  async remove(id: string): Promise<void> {
    await this.store.mutate<UserRecord, true>(COLLECTION, (rows) => {
      const next = rows.filter((r) => r.id !== id);
      if (next.length === rows.length) {
        throw new NotFoundException('usuário não encontrado');
      }
      return { rows: next, result: true };
    });
  }
}
