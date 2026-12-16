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
import { VpnService } from './vpn.service';
import { CreateVpnNetworkDto, UpdateVpnNetworkDto } from './vpn.dto';
import { VpnNetworkPublic } from './vpn.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

// Redes VPN — só admin. A credencial fica cifrada no cofre e nunca volta para a
// tela. "Testar" marca a rede como ativa e o vpn-agent sobe um túnel para ela,
// sem derrubar os outros (recusa só se as rotas conflitarem, issue #121).
@Controller('vpn-networks')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class VpnController {
  constructor(private readonly vpn: VpnService) {}

  @Get()
  list(): Promise<VpnNetworkPublic[]> {
    return this.vpn.listPublicWithStatus();
  }

  @Get(':id/status')
  async status(@Param('id') id: string) {
    const status = await this.vpn.status(id);
    return { status, checkedAt: new Date().toISOString() };
  }

  /** Conecta esta rede (as outras continuam) e espera o resultado. */
  @Post(':id/test')
  @HttpCode(200)
  test(@Param('id') id: string) {
    return this.vpn.test(id);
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
  async disconnect(@Param('id') id: string): Promise<void> {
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
