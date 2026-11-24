import {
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

@Controller('grants')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class GrantsController {
  constructor(
    private readonly grants: GrantsService,
    private readonly users: UsersService,
    private readonly clients: ClientsService,
  ) {}

  @Post()
  async create(@Body() dto: CreateGrantDto): Promise<GrantRecord> {
    const user = await this.users.findById(dto.userId);
    if (!user) throw new NotFoundException('usuário não encontrado');
    const client = await this.clients.findRecord(dto.clientId);
    if (!client) throw new NotFoundException('cliente não encontrado');
    return this.grants.upsert(dto.userId, dto.clientId, dto.access);
  }

  @Get()
  listAll(): Promise<GrantRecord[]> {
    return this.grants.listAll();
  }

  @Get('user/:userId')
  listByUser(@Param('userId') userId: string): Promise<GrantRecord[]> {
    return this.grants.listByUser(userId);
  }

  @Get('client/:clientId')
  listByClient(@Param('clientId') clientId: string): Promise<GrantRecord[]> {
    return this.grants.listByClient(clientId);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.grants.remove(id);
  }
}
