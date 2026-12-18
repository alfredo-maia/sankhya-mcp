import { Module } from '@nestjs/common';
import { OauthModule } from '../oauth/oauth.module';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { ClientsModule } from '../clients/clients.module';
import { ReceitasService } from './receitas.service';
import { ReceitasAdminController, ReceitasInternalController } from './receitas.controller';

/**
 * Relatórios salvos ("receitas") por empresa e dono. TokensModule, StoreModule e AuditModule são
 * globais; os demais dão a resolução da identidade (token → pessoa → concessão na empresa).
 */
@Module({
  imports: [OauthModule, GrantsModule, UsersModule, ClientsModule],
  providers: [ReceitasService],
  controllers: [ReceitasInternalController, ReceitasAdminController],
})
export class ReceitasModule {}
