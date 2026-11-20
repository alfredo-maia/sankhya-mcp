import { Module } from '@nestjs/common';
import { ClientsService } from './clients.service';
import { ClientsController } from './clients.controller';
import { MeController } from './me.controller';
import { GrantsController } from '../grants/grants.controller';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [GrantsModule, UsersModule],
  providers: [ClientsService],
  controllers: [ClientsController, GrantsController, MeController],
  exports: [ClientsService],
})
export class ClientsModule {}
