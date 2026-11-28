import { Module } from '@nestjs/common';
import { MemoryController } from './memory.controller';
import { MemoryService } from './memory.service';
import { AiMemoryClient } from './aimemory.client';
import { OauthModule } from '../oauth/oauth.module';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { ClientsModule } from '../clients/clients.module';

/**
 * Fachada de memória por usuário+empresa sobre o `ai-memory`. TokensModule é
 * @Global (TokensService injetável sem import); VaultModule/StoreModule também
 * são globais. Importa OauthModule/GrantsModule/UsersModule/ClientsModule para o
 * trio de resolução de identidade.
 */
@Module({
  imports: [OauthModule, GrantsModule, UsersModule, ClientsModule],
  providers: [MemoryService, AiMemoryClient],
  controllers: [MemoryController],
})
export class MemoryModule {}
