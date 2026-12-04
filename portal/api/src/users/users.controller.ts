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
import { UsersService } from './users.service';
import { CreateUserDto, SetActiveDto, SetPasswordDto } from './dto';
import { UserPublic } from './user.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly grants: GrantsService,
    private readonly tokens: TokensService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles('admin')
  list(): Promise<UserPublic[]> {
    return this.users.list();
  }

  @Post()
  @Roles('admin')
  create(@Body() dto: CreateUserDto): Promise<UserPublic> {
    return this.users.create(dto);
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
  }
}
