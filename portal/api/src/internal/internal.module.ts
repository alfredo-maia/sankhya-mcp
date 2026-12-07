import { Module } from '@nestjs/common';
import { InternalController } from './internal.controller';
import { InternalService } from './internal.service';
import { TokensModule } from '../tokens/tokens.module';
import { ClientsModule } from '../clients/clients.module';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';
import { OauthModule } from '../oauth/oauth.module';
import { AccessRiskModule } from '../access-risk/access-risk.module';
import { ErpLinksModule } from '../erp-links/erp-links.module';
import { WaLoginModule } from '../wa-login/wa-login.module';

@Module({
  imports: [TokensModule, ClientsModule, GrantsModule, UsersModule, OauthModule, AccessRiskModule, ErpLinksModule, WaLoginModule],
  providers: [InternalService],
  controllers: [InternalController],
})
export class InternalModule {}
