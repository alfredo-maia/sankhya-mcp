import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';
import { eventoJunto } from '../audit/audit.service';
import { hashPassword, verifyPassword } from './password';
import { canonPhone, normalizePhone } from './phone';
import {
  Cargo,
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
  phone?: string | null;
  whatsappAllowed?: boolean;
  cargo?: Cargo | null;
  reportsTo?: string | null;
}

/** Campos de perfil editáveis pelo admin. undefined = mantém; null/'' = limpa. */
export interface ProfilePatch {
  name?: string;
  phone?: string | null;
  whatsappAllowed?: boolean;
  cargo?: Cargo | null;
  reportsTo?: string | null;
}

/**
 * Regras do perfil sobre a lista atual de usuários (função pura, dentro do mutate):
 * telefone válido e único (sem o 9 adicional), superior existente, não é ele mesmo e
 * não forma ciclo. Devolve o registro atualizado.
 */
export function applyProfile(rows: UserRecord[], current: UserRecord, patch: ProfilePatch): UserRecord {
  const next: UserRecord = { ...current };
  if (patch.name !== undefined) {
    const n = String(patch.name).trim();
    if (!n) throw new BadRequestException('nome não pode ficar vazio');
    next.name = n.slice(0, 120);
  }
  if (patch.phone !== undefined) {
    if (patch.phone === null || String(patch.phone).trim() === '') next.phone = null;
    else {
      const phone = normalizePhone(patch.phone);
      if (!phone) throw new BadRequestException('Telefone inválido. Informe DDD e número, ex.: (62) 99123-0496.');
      const canon = canonPhone(phone);
      const clash = rows.find((r) => r.id !== current.id && r.phone && canonPhone(r.phone) === canon);
      if (clash) throw new ConflictException(`Este telefone já está no cadastro de ${clash.name}.`);
      next.phone = phone;
    }
  }
  if (patch.whatsappAllowed !== undefined) next.whatsappAllowed = patch.whatsappAllowed === true;
  if (patch.cargo !== undefined) next.cargo = patch.cargo || null;
  if (patch.reportsTo !== undefined) {
    const boss = patch.reportsTo || null;
    if (boss) {
      if (boss === current.id) throw new BadRequestException('o usuário não pode responder a si mesmo');
      const byId = new Map(rows.map((r) => [r.id, r]));
      if (!byId.has(boss)) throw new BadRequestException('superior não encontrado');
      // sobe a cadeia a partir do superior: se chegar no próprio usuário, é ciclo
      const seen = new Set<string>();
      for (let cur: string | null | undefined = boss; cur; cur = byId.get(cur)?.reportsTo) {
        if (cur === current.id) throw new BadRequestException('hierarquia em ciclo: o superior escolhido responde a este usuário');
        if (seen.has(cur)) break;
        seen.add(cur);
      }
    }
    next.reportsTo = boss;
  }
  if (next.whatsappAllowed && !next.phone) {
    throw new BadRequestException('Para permitir o WhatsApp, cadastre o telefone do usuário.');
  }
  return next;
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

  async create(input: CreateUserInput, createdBy: string | null = null): Promise<UserPublic> {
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
      createdBy,
      createdAt: now,
      updatedAt: now,
    };

    return this.store.mutate<UserRecord, UserPublic>(COLLECTION, (rows) => {
      if (rows.some((r) => r.username === username)) {
        throw new ConflictException('username já existe');
      }
      const withProfile = applyProfile(rows, record, {
        phone: input.phone,
        whatsappAllowed: input.whatsappAllowed,
        cargo: input.cargo,
        reportsTo: input.reportsTo,
      });
      return { rows: [...rows, withProfile], result: toPublic(withProfile) };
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

  /** Troca o perfil. Devolve também o anterior, para a auditoria. */
  async setRole(id: string, role: Role, actorId: string, visto?: Role): Promise<UserPublic> {
    return this.store.mutate<UserRecord, UserPublic>(COLLECTION, (rows) => {
      // conferido na gravação: dois administradores tirando um ao outro juntos deixariam o portal sem nenhum
      if (!rows.some((r) => r.id === actorId && r.active && r.role === 'admin')) throw new ForbiddenException('só o administrador troca o perfil');
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('usuário não encontrado');
      const de = rows[idx].role;
      if (visto && visto !== de) throw new ConflictException('o perfil desta pessoa mudou depois que você abriu a tela; confira e escolha de novo');
      const updated: UserRecord = { ...rows[idx], role, updatedAt: new Date().toISOString() };
      const next = [...rows];
      next[idx] = updated;
      return {
        rows: next,
        result: toPublic(updated),
        junto: eventoJunto({ actorUserId: actorId, tokenId: null, clientId: null, action: 'user.role', result: 'ok', detail: `usuario=${updated.username} de=${de} para=${role}` }),
      };
    });
  }

  /** `soSua`: recusa reativar quem outra pessoa desativou. */
  async setActive(id: string, active: boolean, actorId: string | null = null, soSua = false): Promise<UserPublic> {
    return this.store.mutate<UserRecord, UserPublic>(COLLECTION, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('usuário não encontrado');
      const atual = rows[idx];
      if (soSua && active && !atual.active && atual.deactivatedBy !== actorId) {
        throw new ForbiddenException('esta pessoa foi desativada pelo administrador; só ele pode reativar');
      }
      const updated: UserRecord = {
        ...atual,
        active,
        // desativar de novo não troca o autor: a decisão do administrador continua valendo
        deactivatedBy: active ? null : atual.active ? actorId : atual.deactivatedBy ?? null,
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

  /** Atualiza o perfil (telefone, WhatsApp, cargo, superior, nome). */
  async setProfile(id: string, patch: ProfilePatch): Promise<UserPublic> {
    return this.store.mutate<UserRecord, UserPublic>(COLLECTION, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('usuário não encontrado');
      const updated = { ...applyProfile(rows, rows[idx], patch), updatedAt: new Date().toISOString() };
      const next = [...rows];
      next[idx] = updated;
      return { rows: next, result: toPublic(updated) };
    });
  }

  /** Usuário pelo telefone (forma canônica: com ou sem o 9). */
  async findByPhone(phone: string): Promise<UserRecord | undefined> {
    const canon = canonPhone(phone);
    if (!canon) return undefined;
    const rows = await this.store.readAll<UserRecord>(COLLECTION);
    return rows.find((r) => r.phone && canonPhone(r.phone) === canon);
  }

  async remove(id: string): Promise<void> {
    await this.store.mutate<UserRecord, true>(COLLECTION, (rows) => {
      const next = rows.filter((r) => r.id !== id);
      if (next.length === rows.length) {
        throw new NotFoundException('usuário não encontrado');
      }
      // quem respondia a ele fica sem superior (não aponta para usuário inexistente)
      return { rows: next.map((r) => (r.reportsTo === id ? { ...r, reportsTo: null } : r)), result: true };
    });
  }
}
