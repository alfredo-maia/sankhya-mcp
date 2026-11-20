import { Module } from '@nestjs/common';
import { VaultModule } from './vault/vault.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [VaultModule],
  controllers: [HealthController],
})
export class AppModule {}
