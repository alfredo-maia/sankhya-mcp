import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { GrantsService } from './grants.service';
import { CreateGrantDto } from './dto';
import { GrantRecord } from './grant.types';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { AlcanceService } from '../alcance/alcance.service';

@Controller('grants')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'gerente')
export class GrantsController {
  constructor(
    private readonly grants: GrantsService,
    private readonly users: UsersService,
    private readonly clients: ClientsService,
    private readonly alcance: AlcanceService,
  ) {}

  @Post()
  async create(@Body() dto: CreateGrantDto, @CurrentUser() ator: AuthUser): Promise<GrantRecord> {
    await this.alcance.exigirPessoa(ator, dto.userId);
    await this.alcance.exigirCliente(ator, dto.clientId, 'editar');
    const user = await this.users.findById(dto.userId);
    if (!user) throw new NotFoundException('usuário não encontrado');
    const client = await this.clients.findRecord(dto.clientId);
    if (!client) throw new NotFoundException('cliente não encontrado');
    if (client.especial) throw new BadRequestException('cliente especial: só o administrador tem acesso');
    return this.grants.upsert(dto.userId, dto.clientId, dto.access, ator.sub, ator.role === 'gerente');
  }

  @Get()
  async listAll(@CurrentUser() ator: AuthUser): Promise<GrantRecord[]> {
    return this.alcance.filtrarConcessoes(ator, await this.grants.gravadas());
  }

  @Get('user/:userId')
  async listByUser(@Param('userId') userId: string, @CurrentUser() ator: AuthUser): Promise<GrantRecord[]> {
    await this.alcance.exigirPessoa(ator, userId);
    return this.alcance.filtrarConcessoes(ator, (await this.grants.gravadas()).filter((g) => g.userId === userId));
  }

  @Get('client/:clientId')
  async listByClient(@Param('clientId') clientId: string, @CurrentUser() ator: AuthUser): Promise<GrantRecord[]> {
    await this.alcance.exigirCliente(ator, clientId, 'ver');
    return this.alcance.filtrarConcessoes(ator, (await this.grants.gravadas()).filter((g) => g.clientId === clientId));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentUser() ator: AuthUser): Promise<void> {
    if (ator.role !== 'gerente') return this.grants.remove(id);
    const g = await this.grants.findById(id);
    if (!g || (await this.alcance.filtrarConcessoes(ator, [g])).length === 0) throw new NotFoundException('concessão não encontrada');
    await this.alcance.exigirCliente(ator, g.clientId, 'editar');
    await this.grants.remove(id, ator.sub);
  }
}
