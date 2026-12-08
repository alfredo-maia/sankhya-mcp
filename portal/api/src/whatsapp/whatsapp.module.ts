import { Module } from '@nestjs/common';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { ClientsModule } from '../clients/clients.module';
import { WhatsappController, WhatsappInternalController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';
import { WhatsappGatewayClient } from './whatsapp-gateway.client';

/** Assistente no WhatsApp: vínculo por usuário (Store, Vault e Tokens são globais). */
@Module({
  imports: [GrantsModule, UsersModule, ClientsModule],
  providers: [WhatsappService, WhatsappGatewayClient],
  controllers: [WhatsappController, WhatsappInternalController],
  exports: [WhatsappGatewayClient],
})
export class WhatsappModule {}
