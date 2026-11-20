import { Module } from '@nestjs/common';
import { InternalController } from './internal.controller';
import { InternalService } from './internal.service';
import { TokensModule } from '../tokens/tokens.module';
import { ClientsModule } from '../clients/clients.module';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [TokensModule, ClientsModule, GrantsModule, UsersModule],
  providers: [InternalService],
  controllers: [InternalController],
})
export class InternalModule {}
