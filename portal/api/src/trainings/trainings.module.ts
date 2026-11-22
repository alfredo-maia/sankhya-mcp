import { Module } from '@nestjs/common';
import { TrainingsService } from './trainings.service';
import { TrainingsController } from './trainings.controller';
import { UsersModule } from '../users/users.module';

// UsersModule é necessário porque o JwtAuthGuard (usado no controller) depende
// de UsersService — mesmo padrão de Oauth/Audit/Vpn/Clients.
@Module({
  imports: [UsersModule],
  controllers: [TrainingsController],
  providers: [TrainingsService],
  exports: [TrainingsService],
})
export class TrainingsModule {}
