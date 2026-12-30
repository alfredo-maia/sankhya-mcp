import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { UsersService } from './users.service';
import { PERFIL_INVALIDO, CreateUserDto, SetRoleDto, SetActiveDto, SetPasswordDto, UpdateProfileDto } from './dto';
import { UserPublic } from './user.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AlcanceService } from '../alcance/alcance.service';
import { AuditService } from '../audit/audit.service';
import { WaMemoryService } from '../memory/wa-memory.service';
import { WaHistoricoService } from '../memory/wa-historico.service';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly grants: GrantsService,
    private readonly tokens: TokensService,
    private readonly audit: AuditService,
    private readonly moduleRef: ModuleRef,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  @Roles('admin', 'gerente')
  async list(@CurrentUser() ator: AuthUser): Promise<UserPublic[]> {
    const [todos, pessoas] = await Promise.all([this.users.list(), this.alcance.pessoas(ator)]);
    return pessoas ? todos.filter((u) => pessoas.has(u.id)).map((u) => this.semGenteDeFora(u, pessoas)) : todos;
  }

  /** Superior e autores de fora do alcance saem da resposta. */
  private semGenteDeFora(u: UserPublic, pessoas: Set<string>): UserPublic {
    const limpo: UserPublic = { ...u };
    for (const k of ['reportsTo', 'createdBy'] as const) if (limpo[k] && !pessoas.has(limpo[k]!)) limpo[k] = null;
    return limpo;
  }

  private async ver(u: UserPublic, ator: AuthUser): Promise<UserPublic> {
    const pessoas = await this.alcance.pessoas(ator);
    return pessoas ? this.semGenteDeFora(u, pessoas) : u;
  }

  /** Para quem não é Master, esse perfil não existe: mesma recusa de um perfil inventado. */
  private exigirPerfil(ator: AuthUser, role?: string): void {
    if (role === 'admin' && ator.role !== 'admin') throw new BadRequestException([PERFIL_INVALIDO.message]);
  }

  private async exigirSuperior(ator: AuthUser, bossId: string): Promise<void> {
    const pessoas = await this.alcance.pessoas(ator);
    if (pessoas && !pessoas.has(bossId)) throw new ForbiddenException('superior não encontrado');
  }

  @Post()
  @Roles('admin', 'gerente')
  async create(@Body() dto: CreateUserDto, @CurrentUser() ator: AuthUser): Promise<UserPublic> {
    this.exigirPerfil(ator, dto.role);
    if (dto.reportsTo) await this.exigirSuperior(ator, dto.reportsTo);
    // superior só é aceito depois que as concessões existirem (mesma empresa): na criação
    // o usuário ainda não tem nenhuma; quem não é admin só ganha superior pelo perfil.
    if (dto.reportsTo) await this.assertSameCompany(null, dto.reportsTo);
    return this.users.create(dto, ator.sub);
  }

  /** Telefone, "Permite WhatsApp", cargo e superior. */
  @Patch(':id/profile')
  @Roles('admin', 'gerente')
  async setProfile(
    @Param('id') id: string,
    @Body() dto: UpdateProfileDto,
    @CurrentUser() current: AuthUser,
  ): Promise<UserPublic> {
    await this.alcance.exigirPessoa(current, id);
    if (dto.reportsTo) {
      await this.exigirSuperior(current, dto.reportsTo);
      await this.assertSameCompany(id, dto.reportsTo);
    }
    const user = await this.users.setProfile(id, dto);
    await this.audit.log({
      actorUserId: current.sub,
      tokenId: null,
      clientId: null,
      action: 'user.profile',
      result: 'ok',
      detail: `usuario=${user.username} campos=${Object.keys(dto).join(',')}`,
    });
    return this.ver(user, current);
  }

  /**
   * O superior precisa ser da mesma empresa: as concessões dos dois têm de se cruzar.
   * Master (vê tudo) pode ser superior de qualquer um.
   */
  private async assertSameCompany(userId: string | null, bossId: string): Promise<void> {
    const boss = await this.users.findById(bossId);
    if (!boss) throw new ForbiddenException('superior não encontrado');
    if (boss.role === 'admin') return;
    if (!userId) throw new ForbiddenException('dê as concessões de empresa antes de definir o superior');
    const mine = new Set((await this.grants.listByUser(userId)).map((g) => g.clientId));
    const shared = (await this.grants.listByUser(bossId)).some((g) => mine.has(g.clientId));
    if (!shared) throw new ForbiddenException('o superior precisa ter acesso a pelo menos uma das empresas do usuário');
  }

  /** Nunca o próprio: assim sempre sobra um Master. O Administrador não cria nem muda Master. */
  @Patch(':id/role')
  @Roles('admin', 'gerente')
  async setRole(@Param('id') id: string, @Body() dto: SetRoleDto, @CurrentUser() current: AuthUser): Promise<UserPublic> {
    if (id === current.sub) throw new ForbiddenException('não é possível trocar o próprio perfil; peça a outra pessoa que administre o portal');
    await this.alcance.exigirPessoa(current, id);
    this.exigirPerfil(current, dto.role);
    return this.ver(await this.users.setRole(id, dto.role, current.sub, dto.de), current);
  }

  @Patch(':id/active')
  @Roles('admin', 'gerente')
  async setActive(
    @Param('id') id: string,
    @Body() dto: SetActiveDto,
    @CurrentUser() current: AuthUser,
  ): Promise<UserPublic> {
    if (id === current.sub && dto.active === false) {
      throw new ForbiddenException('não é possível desativar a própria conta');
    }
    await this.alcance.exigirPessoa(current, id);
    return this.ver(await this.users.setActive(id, dto.active, current.sub), current);
  }

  @Patch(':id/password')
  @Roles('admin', 'gerente')
  @HttpCode(204)
  async setPassword(
    @Param('id') id: string,
    @Body() dto: SetPasswordDto,
    @CurrentUser() ator: AuthUser,
  ): Promise<void> {
    await this.alcance.exigirPessoa(ator, id);
    await this.users.setPassword(id, dto.password);
  }

  /** Apaga o 2FA do usuário (celular perdido): no próximo login ele configura de novo. */
  @Post(':id/mfa/reset')
  @Roles('admin', 'gerente')
  @HttpCode(200)
  async resetMfa(
    @Param('id') id: string,
    @CurrentUser() current: AuthUser,
  ): Promise<UserPublic> {
    await this.alcance.exigirPessoa(current, id);
    const user = await this.users.resetMfa(id);
    await this.audit.log({
      actorUserId: current.sub,
      tokenId: null,
      clientId: null,
      action: 'auth.mfa_reset',
      result: 'ok',
      detail: `usuario=${user.username}`,
    });
    return this.ver(user, current);
  }

  @Delete(':id')
  @Roles('admin', 'gerente')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthUser,
  ): Promise<void> {
    if (id === current.sub) {
      throw new ForbiddenException('não é possível remover a própria conta');
    }
    await this.alcance.exigirPessoa(current, id);
    await this.users.remove(id);
    await this.grants.removeByUser(id); // cascata: limpa concessões órfãs
    await this.tokens.removeByUser(id); // cascata: revoga/remove tokens do usuário
    await this.forgetWhatsappMemory(id);
  }

  /**
   * Cascata: apaga a memória e o histórico de conversas do assistente do WhatsApp da pessoa. Busca sem importar o módulo de
   * memória (ele já importa o de usuários). Falha não desfaz a exclusão: sem usuário a memória já
   * fica inacessível; o erro vai para a auditoria.
   */
  private async forgetWhatsappMemory(userId: string): Promise<void> {
    let svc: WaMemoryService;
    try {
      svc = this.moduleRef.get(WaMemoryService, { strict: false });
    } catch {
      return; // módulo de memória fora desta montagem (ex.: testes)
    }
    await svc.esquecerUsuario(userId).catch(async (e: Error) => {
      await this.audit.log({ actorUserId: userId, tokenId: null, clientId: null, action: 'wa.memoria.usuario-excluido', result: 'error', detail: e.message.slice(0, 200) });
    });
    // histórico de conversas do WhatsApp (guardado no portal, cifrado): sai junto
    let hist: WaHistoricoService;
    try {
      hist = this.moduleRef.get(WaHistoricoService, { strict: false });
    } catch (e) {
      // não some em silêncio: o histórico ficaria guardado depois da exclusão
      await this.audit.log({ actorUserId: userId, tokenId: null, clientId: null, action: 'wa.historico.apagar', result: 'error', detail: `serviço indisponível: ${(e as Error).message}`.slice(0, 200) });
      return;
    }
    await hist.apagarUsuario(userId).catch(async (e: Error) => {
      await this.audit.log({ actorUserId: userId, tokenId: null, clientId: null, action: 'wa.historico.apagar', result: 'error', detail: e.message.slice(0, 200) });
    });
  }
}
