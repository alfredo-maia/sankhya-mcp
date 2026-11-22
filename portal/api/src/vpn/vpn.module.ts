import { Global, Module } from '@nestjs/common';
import { VpnService } from './vpn.service';
import { VpnController } from './vpn.controller';
import { UsersModule } from '../users/users.module';

// @Global: VpnService é injetado por ClientsService (preflight do teste) e por
// InternalService (rótulo da rede no ResolveResult). UsersModule é necessário
// porque o VpnController usa JwtAuthGuard, que depende de UsersService
// (mesmo padrão de OauthModule/AuditModule/ClientsModule).
@Global()
@Module({
  imports: [UsersModule],
  controllers: [VpnController],
  providers: [VpnService],
  exports: [VpnService],
})
export class VpnModule {}
