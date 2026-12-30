import { Controller, Get, UseGuards } from '@nestjs/common';
import { ClientsService } from './clients.service';
import { ClientPublic } from './client.types';
import { GrantsService } from '../grants/grants.service';
import { Access } from '../grants/grant.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';

export interface MyClient extends ClientPublic {
  access: Access;
}

@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(
    private readonly clients: ClientsService,
    private readonly grants: GrantsService,
  ) {}

  /** Clientes que o usuário logado pode acessar (admin enxerga todos). */
  @Get('clients')
  async myClients(@CurrentUser() user: AuthUser): Promise<MyClient[]> {
    const all = await this.clients.list();
    if (user.role === 'admin') {
      return all.map((c) => ({ ...c, access: 'write' as Access }));
    }
    const grants = await this.grants.listByUser(user.sub);
    const byClient = new Map(grants.map((g) => [g.clientId, g.access]));
    return all
      .filter((c) => byClient.has(c.id) && c.active)
      .map(({ createdBy: _dono, especial: _marca, ...c }) => ({ ...c, access: byClient.get(c.id)! }));
  }
}
