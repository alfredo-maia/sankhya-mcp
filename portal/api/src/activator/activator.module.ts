import { Module } from '@nestjs/common';
import { ActivatorController } from './activator.controller';
import { ActivatorService } from './activator.service';
import { UsersModule } from '../users/users.module';

// UsersModule: o JwtAuthGuard depende de UsersService (mesmo padrão de Trainings).
@Module({
  imports: [UsersModule],
  controllers: [ActivatorController],
  providers: [ActivatorService],
})
export class ActivatorModule {}
