import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { ErpLinksController } from './erp-links.controller';
import { ErpLinksService } from './erp-links.service';

/** Vínculo com o usuário do Sankhya (Store e Audit são globais; UsersModule é exigido pelo JwtAuthGuard). */
@Module({
  imports: [ClientsModule, GrantsModule, UsersModule],
  providers: [ErpLinksService],
  controllers: [ErpLinksController],
  exports: [ErpLinksService],
})
export class ErpLinksModule {}
