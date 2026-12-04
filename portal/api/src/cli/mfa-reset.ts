// Emergência: apaga o 2FA de um usuário direto no servidor (ex.: o único admin perdeu o
// celular e os códigos de recuperação). Uso, no host:
//   docker exec snkia-portal-api-1 node dist/cli/mfa-reset.js <usuario>
// No próximo login a pessoa configura o autenticador de novo. Fica registrado na auditoria.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';

async function main() {
  const username = process.argv[2];
  if (!username) {
    console.error('uso: node dist/cli/mfa-reset.js <usuario>');
    process.exit(2);
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const users = app.get(UsersService);
    const user = await users.findByUsername(username);
    if (!user) {
      console.error(`usuário "${username}" não encontrado`);
      process.exit(1);
    }
    await users.resetMfa(user.id);
    await app.get(AuditService).log({
      actorUserId: null,
      tokenId: null,
      clientId: null,
      action: 'auth.mfa_reset',
      result: 'ok',
      detail: `usuario=${user.username} via=cli-servidor`,
    });
    console.log(`2FA de "${user.username}" apagado. No próximo login, configure o autenticador de novo.`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error('falha:', e instanceof Error ? e.message : e);
  process.exit(1);
});
