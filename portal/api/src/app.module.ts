import { Module } from '@nestjs/common';
import { VaultModule } from './vault/vault.module';
import { StoreModule } from './store/store.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { ClientsModule } from './clients/clients.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [StoreModule, VaultModule, UsersModule, AuthModule, ClientsModule],
  controllers: [HealthController],
})
export class AppModule {}
