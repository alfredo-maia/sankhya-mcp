import {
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

@Controller('clients')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ClientsController {
  constructor(
    private readonly clients: ClientsService,
    private readonly grants: GrantsService,
  ) {}

  @Get()
  list(): Promise<ClientPublic[]> {
    return this.clients.list();
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<ClientPublic> {
    return this.clients.findPublic(id);
  }

  @Post()
  create(@Body() dto: CreateClientDto, @CurrentUser() current?: AuthUser): Promise<ClientPublic> {
    return this.clients.create(dto, current?.sub ?? null);
  }

  @Post('locate-button')
  @HttpCode(200)
  locateButton(@Body() dto: LocateButtonDto): Promise<LocateButtonResult> {
    return this.clients.locateButton(dto);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
    @CurrentUser() current?: AuthUser,
  ): Promise<ClientPublic> {
    // o ator vai para a auditoria do glossário (sem o conteúdo)
    return this.clients.update(id, dto, current?.sub ?? null);
  }

  /** Sugestão de identidade visual lida do site da empresa (não salva; o admin confere). */
  @Post(':id/branding/suggest')
  @HttpCode(200)
  suggestBranding(@Param('id') id: string, @Body() dto: SuggestBrandingDto) {
    return this.clients.suggestBranding(id, dto.website);
  }

  @Post(':id/test')
  @HttpCode(200)
  test(@Param('id') id: string) {
    return this.clients.testConnection(id);
  }

  @Get(':id/tests')
  tests(@Param('id') id: string) {
    return this.clients.getTestHistory(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.clients.remove(id);
    await this.grants.removeByClient(id); // cascata: limpa concessões órfãs
  }
}
