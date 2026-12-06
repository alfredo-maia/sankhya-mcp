import { Module } from '@nestjs/common';
import { ConsultasService } from './consultas.service';
import { ConsultasController } from './consultas.controller';
import { UsersModule } from '../users/users.module';
import { GrantsModule } from '../grants/grants.module';
import { ClientsModule } from '../clients/clients.module';

// StoreModule e AuditModule (ToolCallsService, AuditService) são @Global.
@Module({
  imports: [UsersModule, GrantsModule, ClientsModule],
  providers: [ConsultasService],
  controllers: [ConsultasController],
})
export class ConsultasModule {}
