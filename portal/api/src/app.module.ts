import { Module } from '@nestjs/common';
import { VaultModule } from './vault/vault.module';
import { StoreModule } from './store/store.module';
import { AuditModule } from './audit/audit.module';
import { UsersModule } from './users/users.module';
import { AlcanceModule } from './alcance/alcance.module';
import { AuthModule } from './auth/auth.module';
import { ClientsModule } from './clients/clients.module';
import { VpnModule } from './vpn/vpn.module';
import { TokensModule } from './tokens/tokens.module';
import { InternalModule } from './internal/internal.module';
import { MemoryModule } from './memory/memory.module';
import { ReceitasModule } from './receitas/receitas.module';
import { ErpLinksModule } from './erp-links/erp-links.module';
import { WaLoginModule } from './wa-login/wa-login.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { OauthModule } from './oauth/oauth.module';
import { AccessRiskModule } from './access-risk/access-risk.module';
import { ConsultasModule } from './consultas/consultas.module';
import { TrainingsModule } from './trainings/trainings.module';
import { ActivatorModule } from './activator/activator.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    StoreModule,
    VaultModule,
    AuditModule,
    AlcanceModule,
    UsersModule,
    AuthModule,
    ClientsModule,
    VpnModule,
    TokensModule,
    OauthModule,
    AccessRiskModule,
    ConsultasModule,
    TrainingsModule,
    ActivatorModule,
    InternalModule,
    MemoryModule,
    ReceitasModule,
    WhatsappModule,
    ErpLinksModule,
    WaLoginModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
