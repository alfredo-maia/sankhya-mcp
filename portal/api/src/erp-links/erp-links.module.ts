import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { GrantsModule } from '../grants/grants.module';
import { ErpLinksController } from './erp-links.controller';
import { ErpLinksService } from './erp-links.service';

/** Vínculo com o usuário do Sankhya (Store e Audit são globais). */
@Module({
  imports: [ClientsModule, GrantsModule],
  providers: [ErpLinksService],
  controllers: [ErpLinksController],
  exports: [ErpLinksService],
})
export class ErpLinksModule {}
