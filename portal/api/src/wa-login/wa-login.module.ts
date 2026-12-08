import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { ErpLinksModule } from '../erp-links/erp-links.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { PortalSankhyaController, WaLoginInternalController, WaLoginPublicController, WaNumberAdminController } from './wa-login.controller';
import { WaLoginService } from './wa-login.service';

/** Número da empresa no WhatsApp + login do Sankhya pelo link (Store, Vault, Tokens e Audit são globais). */
@Module({
  imports: [ClientsModule, GrantsModule, UsersModule, ErpLinksModule, WhatsappModule],
  providers: [WaLoginService],
  controllers: [WaLoginPublicController, WaLoginInternalController, WaNumberAdminController, PortalSankhyaController],
  exports: [WaLoginService],
})
export class WaLoginModule {}
