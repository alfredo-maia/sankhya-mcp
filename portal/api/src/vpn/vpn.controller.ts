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

// CRUD de redes VPN — só admin. Metadado apenas; a credencial do túnel vive no
// env_file do sidecar (deploy), nunca aqui.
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

  @Post()
  create(@Body() dto: CreateVpnNetworkDto) {
    return this.vpn.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateVpnNetworkDto) {
    return this.vpn.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.vpn.remove(id);
  }
}
