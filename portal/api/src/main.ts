import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
  const port = Number(process.env.PORTAL_PORT || 3300);
  const host = process.env.PORTAL_HOST || '127.0.0.1';
  await app.listen(port, host);
  // eslint-disable-next-line no-console
  console.log(`[portal-api] ouvindo em http://${host}:${port}`);
}

bootstrap().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('[portal-api] falha ao subir:', e.message);
  process.exit(1);
});
