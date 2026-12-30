import { Module } from '@nestjs/common';
import { AccessRiskService } from './access-risk.service';
import { AccessRiskController } from './access-risk.controller';
import { UsersModule } from '../users/users.module';

// StoreModule, AuditModule e TokensModule são @Global; UsersModule por causa do JwtAuthGuard.
@Module({
  imports: [UsersModule],
  providers: [AccessRiskService],
  controllers: [AccessRiskController],
  exports: [AccessRiskService],
})
export class AccessRiskModule {}
