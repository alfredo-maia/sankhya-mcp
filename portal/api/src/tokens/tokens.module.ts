import { Global, Module } from '@nestjs/common';
import { TokensService } from './tokens.service';
import { TokensController } from './tokens.controller';
import { GrantsModule } from '../grants/grants.module';
import { UsersModule } from '../users/users.module';

/**
 * @Global para que TokensService seja injetável fora do grafo de imports
 * (ex.: UsersController faz cascata ao excluir usuário) sem criar ciclo
 * Users<->Tokens. Importa UsersModule porque TokensController usa o
 * JwtAuthGuard (que depende de UsersService) no seu contexto.
 */
@Global()
@Module({
  imports: [GrantsModule, UsersModule],
  providers: [TokensService],
  controllers: [TokensController],
  exports: [TokensService],
})
export class TokensModule {}
