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
import { VpnService } from './vpn.service';
import { CreateVpnNetworkDto, UpdateVpnNetworkDto } from './vpn.dto';
import { VpnNetworkPublic } from './vpn.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { AlcanceService } from '../alcance/alcance.service';

// Redes VPN: o cadastro é só do admin; o gerente vê, testa e desconecta as do alcance dele
// (docs/specs/206-perfil-gerente-rede.md). A credencial fica cifrada no cofre e nunca volta para a
// tela. "Testar" marca a rede como ativa e o vpn-agent sobe um túnel para ela,
// sem derrubar os outros (recusa só se as rotas conflitarem, issue #121).
const semOutraVpn = (estado: string | null | undefined, erro: string | null | undefined): string | null =>
  estado === 'route_conflict' ? 'As rotas desta VPN conflitam com as de outra já conectada. Fale com o administrador.' : erro ?? null;

@Controller('vpn-networks')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class VpnController {
  constructor(
    private readonly vpn: VpnService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  @Roles('admin', 'gerente')
  async list(@CurrentUser() ator: AuthUser): Promise<(Partial<VpnNetworkPublic> & { podeDesconectar?: boolean })[]> {
    const [todas, minhas] = await Promise.all([this.vpn.listPublicWithStatus(), this.alcance.redes(ator)]);
    if (!minhas) return todas;
    // anotações e quem cadastrou são do administrador; o erro de conflito cita a VPN de outra empresa
    return todas
      .filter((r) => minhas.has(r.id))
      .map(({ notes: _n, createdBy: _c, ...r }) => ({ ...r, lastError: semOutraVpn(r.tunnelState, r.lastError), podeDesconectar: !minhas.get(r.id!)!.compartilhada }));
  }

  @Get(':id/status')
  @Roles('admin', 'gerente')
  async status(@Param('id') id: string, @CurrentUser() ator: AuthUser) {
    await this.alcance.exigirVpn(ator, id);
    const status = await this.vpn.status(id);
    return { status, checkedAt: new Date().toISOString() };
  }

  /** Conecta esta rede (as outras continuam) e espera o resultado. */
  @Post(':id/test')
  @HttpCode(200)
  @Roles('admin', 'gerente')
  async test(@Param('id') id: string, @CurrentUser() ator: AuthUser) {
    const rede = await this.alcance.exigirVpn(ator, id);
    // em uso por outra empresa: informa o estado sem reiniciar o túnel dela
    const r = await this.vpn.test(id, undefined, !rede?.compartilhada);
    return rede ? { ...r, lastError: semOutraVpn(r.tunnelState, r.lastError) } : r;
  }

  /** Desconecta todas as VPNs. */
  @Post('disconnect')
  @HttpCode(204)
  async disconnectAll(): Promise<void> {
    await this.vpn.disconnect();
  }

  /** Desconecta só esta VPN. */
  @Post(':id/disconnect')
  @HttpCode(204)
  @Roles('admin', 'gerente')
  async disconnect(@Param('id') id: string, @CurrentUser() ator: AuthUser): Promise<void> {
    if ((await this.alcance.exigirVpn(ator, id))?.compartilhada) {
      throw new ForbiddenException('esta VPN só pode ser desconectada pelo administrador');
    }
    await this.vpn.disconnect(id);
  }

  @Post()
  async create(@Body() dto: CreateVpnNetworkDto) {
    const rec = await this.vpn.create(dto);
    return this.publicOf(rec.id);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateVpnNetworkDto) {
    await this.vpn.update(id, dto);
    return this.publicOf(id);
  }

  /** Visão pública (sem senha) de uma rede recém-gravada. */
  private async publicOf(id: string): Promise<VpnNetworkPublic | undefined> {
    return (await this.vpn.listPublicWithStatus()).find((r) => r.id === id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.vpn.remove(id);
  }
}
