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
import { AutorDaVpn, VpnService } from './vpn.service';
import { AprovarVpnDto, CreateVpnNetworkDto, UpdateVpnNetworkDto } from './vpn.dto';
import { VpnNetworkPublic } from './vpn.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';
import { AlcanceService } from '../alcance/alcance.service';

// Redes VPN (docs/specs/215-perfil-master.md): o Administrador vê, cadastra e muda as que não são de
// Cliente Especial; o que ele muda só conecta depois que o Master aprova (206-perfil-gerente-vpn.md).
// A credencial fica cifrada no cofre e nunca volta para a
// tela. "Testar" marca a rede como ativa e o vpn-agent sobe um túnel para ela,
// sem derrubar os outros (recusa só se as rotas conflitarem, issue #121).
const semOutraVpn = (estado: string | null | undefined, erro: string | null | undefined): string | null =>
  estado === 'route_conflict' ? 'As rotas desta VPN conflitam com as de outra já conectada. Fale com quem administra o portal.' : erro ?? null;

const autor = (ator: AuthUser): AutorDaVpn => ({ id: ator.sub, aprovacao: ator.role !== 'admin' });

/** O que a pessoa vê de cada rede. */
type RedeVista = Partial<VpnNetworkPublic> & { podeDesconectar?: boolean; podeEditar?: boolean };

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
  async list(@CurrentUser() ator: AuthUser): Promise<RedeVista[]> {
    const [todas, minhas, cita] = await Promise.all([this.vpn.listPublicWithStatus(), this.alcance.redes(ator), this.alcance.citaDeFora(ator)]);
    if (!minhas || !cita) return todas;
    // quem cadastrou só o Master vê; a anotação e o erro de conflito podem citar um Cliente Especial,
    // mesmo na VPN que ele cadastrou, porque o Master também escreve nela
    return todas
      .filter((r) => minhas.has(r.id))
      .map(({ notes, createdBy: _c, deAdministrador: _a, versaoDaSenha: _v, ...r }) => {
        const { compartilhada } = minhas.get(r.id)!;
        return { ...r, ...(compartilhada || cita(notes) ? {} : { notes }), lastError: semOutraVpn(r.tunnelState, r.lastError), podeDesconectar: !compartilhada, podeEditar: !compartilhada };
      });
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
      throw new ForbiddenException('esta VPN não pode ser desconectada agora');
    }
    await this.vpn.disconnect(id);
  }

  @Post()
  @Roles('admin', 'gerente')
  async create(@Body() dto: CreateVpnNetworkDto, @CurrentUser() ator: AuthUser) {
    const rec = await this.vpn.create(dto, autor(ator));
    return this.vista(ator, rec.id);
  }

  @Patch(':id')
  @Roles('admin', 'gerente')
  async update(@Param('id') id: string, @Body() dto: UpdateVpnNetworkDto, @CurrentUser() ator: AuthUser) {
    await this.alcance.exigirVpnEditavel(ator, id);
    await this.vpn.update(id, dto, autor(ator));
    return this.vista(ator, id);
  }

  /** Só o Master (regra da classe). */
  @Post(':id/aprovar')
  @HttpCode(200)
  async aprovar(@Param('id') id: string, @Body() dto: AprovarVpnDto, @CurrentUser() ator: AuthUser) {
    await this.vpn.aprovar(id, dto.versao, autor(ator));
    return this.vista(ator, id);
  }

  /** Uma rede recém-gravada, sem senha, como a pessoa a vê na lista. */
  private async vista(ator: AuthUser, id: string): Promise<RedeVista | undefined> {
    return (await this.list(ator)).find((r) => r.id === id);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('admin', 'gerente')
  async remove(@Param('id') id: string, @CurrentUser() ator: AuthUser): Promise<void> {
    await this.alcance.exigirVpnEditavel(ator, id);
    await this.vpn.remove(id, autor(ator));
  }
}
