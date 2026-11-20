import { Global, Logger, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { UsersModule } from '../users/users.module';

function resolveJwtSecret(): string {
  const secret = process.env.PORTAL_JWT_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'PORTAL_JWT_SECRET ausente ou curto (>=16 chars) — obrigatório em produção.',
    );
  }
  // dev: segredo efêmero (tokens não sobrevivem a restart) — avisa.
  new Logger('AuthModule').warn(
    'PORTAL_JWT_SECRET ausente — usando segredo efêmero de desenvolvimento.',
  );
  return require('crypto').randomBytes(32).toString('base64');
}

@Global()
@Module({
  imports: [
    UsersModule,
    JwtModule.register({
      secret: resolveJwtSecret(),
      signOptions: { issuer: 'sankhya-mcp-portal' },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, RolesGuard],
  exports: [AuthService, JwtAuthGuard, RolesGuard, JwtModule],
})
export class AuthModule {}
