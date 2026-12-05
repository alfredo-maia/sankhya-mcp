import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuditService } from './audit.service';
import { ApiLogService } from './api-log.service';
import { ApiLogMiddleware } from './api-log.middleware';
import { RetentionService } from './retention.service';
import { ToolCallsService } from './tool-calls.service';
import { AuditController } from './audit.controller';
import { UsersModule } from '../users/users.module';

// StoreModule e AuthModule são @Global; UsersModule é necessário porque o
// JwtAuthGuard (usado no AuditController) depende de UsersService.
@Global()
@Module({
  imports: [UsersModule],
  controllers: [AuditController],
  providers: [AuditService, ApiLogService, RetentionService, ToolCallsService],
  exports: [AuditService, ApiLogService, RetentionService, ToolCallsService],
})
export class AuditModule implements NestModule {
  // Middleware global: roda antes dos guards → captura 401/403/404 também.
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(ApiLogMiddleware).forRoutes('*');
  }
}
