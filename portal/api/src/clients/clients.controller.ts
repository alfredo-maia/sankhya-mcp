import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ClientsService } from './clients.service';
import { CreateClientDto, LocateButtonDto, SuggestBrandingDto, UpdateClientDto } from './dto';
import { LocateButtonResult } from './connection-test';
import { ClientPublic } from './client.types';
import { GrantsService } from '../grants/grants.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { AlcanceService, ClienteAlcancado } from '../alcance/alcance.service';

@Controller('clients')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'gerente')
export class ClientsController {
  constructor(
    private readonly clients: ClientsService,
    private readonly grants: GrantsService,
    private readonly alcance: AlcanceService,
  ) {}

  /** Quem cadastrou só o administrador vê; o gerente sabe se é dele e com que acesso. */
  private paraGerente(c: ClientPublic, a: ClienteAlcancado): ClientPublic & ClienteAlcancado {
    const { createdBy: _dono, especial: _marca, ...resto } = c;
    return { ...resto, ...a };
  }

  /** Para quem não é administrador, a marca de cliente especial não existe: mesma recusa de um campo inventado. */
  private exigirAdminNaMarca(ator: AuthUser, dto: { especial?: boolean }): void {
    if (dto.especial !== undefined && ator.role !== 'admin') throw new BadRequestException(['property especial should not exist']);
  }

  private async ver(ator: AuthUser, c: ClientPublic): Promise<ClientPublic> {
    const meus = await this.alcance.clientes(ator);
    return meus ? this.paraGerente(c, meus.get(c.id)!) : c;
  }

  @Get()
  async list(@CurrentUser() ator: AuthUser): Promise<ClientPublic[]> {
    const [todos, meus] = await Promise.all([this.clients.list(), this.alcance.clientes(ator)]);
    return meus ? todos.filter((c) => meus.has(c.id)).map((c) => this.paraGerente(c, meus.get(c.id)!)) : todos;
  }

  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() ator: AuthUser): Promise<ClientPublic> {
    await this.alcance.exigirCliente(ator, id, 'ver');
    return this.ver(ator, await this.clients.findPublic(id));
  }

  @Post()
  async create(@Body() dto: CreateClientDto, @CurrentUser() ator: AuthUser): Promise<ClientPublic> {
    this.exigirAdminNaMarca(ator, dto);
    if (ator.role !== 'gerente') return this.clients.create(dto, ator.sub);
    if (dto.vpnNetworkId?.trim()) await this.alcance.exigirVpn(ator, dto.vpnNetworkId.trim());
    const novo = await this.clients.create(dto, ator.sub, { confereDestino: true });
    await this.grants.upsert(ator.sub, novo.id, 'write', ator.sub);
    return this.ver(ator, novo);
  }

  @Post('locate-button')
  @HttpCode(200)
  async locateButton(@Body() dto: LocateButtonDto, @CurrentUser() ator: AuthUser): Promise<LocateButtonResult> {
    if (dto.clientId) await this.alcance.exigirCliente(ator, dto.clientId, 'editar');
    return this.clients.locateButton(dto, { confereDestino: ator.role === 'gerente' });
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
    @CurrentUser() ator: AuthUser,
  ): Promise<ClientPublic> {
    await this.alcance.exigirCliente(ator, id, 'editar');
    this.exigirAdminNaMarca(ator, dto);
    if (dto.vpnNetworkId?.trim()) await this.alcance.exigirVpn(ator, dto.vpnNetworkId.trim());
    // o ator vai para a auditoria do glossário (sem o conteúdo)
    const meus = await this.alcance.clientes(ator);
    const limites = { exigeVersao: true, ...(meus ? { exigeCredencial: true, confereDestino: true } : {}) };
    return this.ver(ator, await this.clients.update(id, dto, ator.sub, limites));
  }

  /** Sugestão de identidade visual lida do site da empresa (não salva; o admin confere). */
  @Post(':id/branding/suggest')
  @HttpCode(200)
  async suggestBranding(@Param('id') id: string, @Body() dto: SuggestBrandingDto, @CurrentUser() ator: AuthUser) {
    await this.alcance.exigirCliente(ator, id, 'editar');
    return this.clients.suggestBranding(id, dto.website);
  }

  @Post(':id/test')
  @HttpCode(200)
  async test(@Param('id') id: string, @CurrentUser() ator: AuthUser) {
    await this.alcance.exigirCliente(ator, id, 'ver');
    return this.clients.testConnection(id);
  }

  @Get(':id/tests')
  async tests(@Param('id') id: string, @CurrentUser() ator: AuthUser) {
    await this.alcance.exigirCliente(ator, id, 'ver');
    return this.clients.getTestHistory(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentUser() ator: AuthUser): Promise<void> {
    await this.alcance.exigirCliente(ator, id, 'dono');
    await this.clients.remove(id);
    await this.grants.removeByClient(id); // cascata: limpa concessões órfãs
  }
}
