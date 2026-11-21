import { Module } from '@nestjs/common';
import { OauthService } from './oauth.service';
import { OauthController, OauthMetadataController } from './oauth.controller';
import { GrantsModule } from '../grants/grants.module';

// StoreModule é global; AuthModule (@Global) fornece o JwtAuthGuard.
@Module({
  imports: [GrantsModule],
  providers: [OauthService],
  controllers: [OauthMetadataController, OauthController],
  exports: [OauthService],
})
export class OauthModule {}
