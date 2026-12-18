import {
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
import { CreateUserDto, SetActiveDto, SetPasswordDto, UpdateProfileDto } from './dto';
import { UserPublic } from './user.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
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
  ) {}

  @Get()
  @Roles('admin')
  list(): Promise<UserPublic[]> {
    return this.users.list();
  }

  @Post()
  @Roles('admin')
  async create(@Body() dto: CreateUserDto): Promise<UserPublic> {
    // superior só é aceito depois que as concessões existirem (mesma empresa): na criação
    // o usuário ainda não tem nenhuma; quem não é admin só ganha superior pelo perfil.
    if (dto.reportsTo) await this.assertSameCompany(null, dto.reportsTo);
    return this.users.create(dto);
  }

  /** Telefone, "Permite WhatsApp", cargo e superior. */
  @Patch(':id/profile')
  @Roles('admin')
  async setProfile(
    @Param('id') id: string,
    @Body() dto: UpdateProfileDto,
    @CurrentUser() current: AuthUser,
  ): Promise<UserPublic> {
    if (dto.reportsTo) await this.assertSameCompany(id, dto.reportsTo);
    const user = await this.users.setProfile(id, dto);
    await this.audit.log({
      actorUserId: current.sub,
      tokenId: null,
      clientId: null,
      action: 'user.profile',
      result: 'ok',
      detail: `usuario=${user.username} campos=${Object.keys(dto).join(',')}`,
    });
    return user;
  }

  /**
   * O superior precisa ser da mesma empresa: as concessões dos dois têm de se cruzar.
   * Admin (vê tudo) pode ser superior de qualquer um.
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

  @Patch(':id/active')
  @Roles('admin')
  async setActive(
    @Param('id') id: string,
    @Body() dto: SetActiveDto,
    @CurrentUser() current: AuthUser,
  ): Promise<UserPublic> {
    if (id === current.sub && dto.active === false) {
      throw new ForbiddenException('não é possível desativar a própria conta');
    }
    return this.users.setActive(id, dto.active);
  }

  @Patch(':id/password')
  @Roles('admin')
  @HttpCode(204)
  async setPassword(
    @Param('id') id: string,
    @Body() dto: SetPasswordDto,
  ): Promise<void> {
    await this.users.setPassword(id, dto.password);
  }

  /** Apaga o 2FA do usuário (celular perdido): no próximo login ele configura de novo. */
  @Post(':id/mfa/reset')
  @Roles('admin')
  @HttpCode(200)
  async resetMfa(
    @Param('id') id: string,
    @CurrentUser() current: AuthUser,
  ): Promise<UserPublic> {
    const user = await this.users.resetMfa(id);
    await this.audit.log({
      actorUserId: current.sub,
      tokenId: null,
      clientId: null,
      action: 'auth.mfa_reset',
      result: 'ok',
      detail: `usuario=${user.username}`,
    });
    return user;
  }

  @Delete(':id')
  @Roles('admin')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthUser,
  ): Promise<void> {
    if (id === current.sub) {
      throw new ForbiddenException('não é possível remover a própria conta');
    }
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
