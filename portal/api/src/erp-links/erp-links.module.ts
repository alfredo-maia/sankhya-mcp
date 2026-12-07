import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { GrantsModule } from '../grants/grants.module';
import { ErpLinksService } from './erp-links.service';

/** Vínculo com o usuário do Sankhya (Store e Audit são globais). Sem rota própria: usado pelo wa-login. */
@Module({
  imports: [ClientsModule, GrantsModule],
  providers: [ErpLinksService],
  exports: [ErpLinksService],
})
export class ErpLinksModule {}
