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
  Put,
  UseGuards,
} from '@nestjs/common';
import { GrantsService } from './grants.service';
import { CreateGrantDto, PermissaoDadosDto } from './dto';
import { GrantRecord, PermissaoDadosRecord } from './grant.types';
import { AuditService } from '../audit/audit.service';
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
    private readonly audit: AuditService,
  ) {}

  @Post()
  async create(@Body() dto: CreateGrantDto, @CurrentUser() ator: AuthUser): Promise<GrantRecord> {
    await this.alcance.exigirPessoa(ator, dto.userId);
    await this.alcance.exigirCliente(ator, dto.clientId);
    const user = await this.users.findById(dto.userId);
    if (!user) throw new NotFoundException('usuário não encontrado');
    const client = await this.clients.findRecord(dto.clientId);
    if (!client) throw new NotFoundException('cliente não encontrado');
    if (client.especial) throw new BadRequestException('Cliente Especial: só o Master tem acesso');
    return this.grants.upsert(dto.userId, dto.clientId, dto.access, ator.sub);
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

  /** O que a pessoa recebe na conversa, por cliente do alcance de quem pergunta. */
  @Get('user/:userId/dados')
  async permissoesDados(@Param('userId') userId: string, @CurrentUser() ator: AuthUser): Promise<PermissaoDadosRecord[]> {
    await this.alcance.exigirPessoa(ator, userId);
    const meus = await this.alcance.clientes(ator);
    const pessoas = await this.alcance.pessoas(ator);
    return (await this.grants.permissoesDaPessoa(userId))
      .filter((p) => !meus || meus.has(p.clientId))
      .map((p) => (pessoas && !pessoas.has(p.porUserId) ? { ...p, porUserId: '' } : p));
  }

  @Put('user/:userId/dados/:clientId')
  async gravarPermissaoDados(
    @Param('userId') userId: string,
    @Param('clientId') clientId: string,
    @Body() dto: PermissaoDadosDto,
    @CurrentUser() ator: AuthUser,
  ): Promise<PermissaoDadosRecord> {
    await this.alcance.exigirPessoa(ator, userId);
    await this.alcance.exigirCliente(ator, clientId);
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException('usuário não encontrado');
    if (!(await this.clients.findRecord(clientId))) throw new NotFoundException('cliente não encontrado');
    if (user.role !== 'admin' && !(await this.grants.accessOf(userId, clientId))) throw new BadRequestException('Esta pessoa ainda não tem acesso a este cliente.');
    const evento = {
      actorUserId: ator.sub, tokenId: null, clientId, action: 'permissao-dados',
      detail: `pessoa=${user.username} dados pessoais=${dto.dadosPessoais ? 'sim' : 'não'} folha=${dto.folha ? 'sim' : 'não'}`,
    };
    // o registro vem antes: sem ele, nada muda
    await this.audit.exigir({ ...evento, result: 'ok' });
    try {
      return await this.grants.gravarPermissaoDados(userId, clientId, dto, ator.sub);
    } catch (erro) {
      await this.audit.log({ ...evento, result: 'error', detail: `${evento.detail}: não gravado` });
      throw erro;
    }
  }

  @Get('client/:clientId')
  async listByClient(@Param('clientId') clientId: string, @CurrentUser() ator: AuthUser): Promise<GrantRecord[]> {
    await this.alcance.exigirCliente(ator, clientId);
    return this.alcance.filtrarConcessoes(ator, (await this.grants.gravadas()).filter((g) => g.clientId === clientId));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentUser() ator: AuthUser): Promise<void> {
    if (ator.role !== 'gerente') return this.grants.remove(id);
    const g = await this.grants.findById(id);
    if (!g || (await this.alcance.filtrarConcessoes(ator, [g])).length === 0) throw new NotFoundException('concessão não encontrada');
    await this.alcance.exigirPessoa(ator, g.userId);
    await this.grants.remove(id);
  }
}
