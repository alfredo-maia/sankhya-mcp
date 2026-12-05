import { Module } from '@nestjs/common';
import { OauthService } from './oauth.service';
import { OauthController, OauthMetadataController } from './oauth.controller';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { ClientsModule } from '../clients/clients.module';

// StoreModule é global; AuthModule (@Global) fornece o JwtAuthGuard, mas o guard
// depende de UsersService → UsersModule precisa estar no contexto deste módulo.
@Module({
  imports: [GrantsModule, UsersModule, ClientsModule],
  providers: [OauthService],
  controllers: [OauthMetadataController, OauthController],
  exports: [OauthService],
})
export class OauthModule {}
