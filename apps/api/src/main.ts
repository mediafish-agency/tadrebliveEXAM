import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { env, isProd } from './config/env.js';
import { configureApp } from './core/http/app-setup.js';
import { requestLog } from './core/http/request-log.js';

async function bootstrap() {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    // JSON lines in production (journald)
    logger: new ConsoleLogger({ json: isProd(), prefix: 'exam' }),
  });
  app.use(requestLog);
  configureApp(app); // trust proxy (loopback), helmet, cookies, 1 MB JSON, shutdown hooks, graceful drain
  const log = new Logger('process');
  process.on('unhandledRejection', (err) => log.error({ msg: 'unhandledRejection', err: err instanceof Error ? err.stack : String(err) }));
  await app.listen(e.PORT, e.BIND);
  log.log(`exam API listening on ${e.BIND}:${e.PORT}`);
}

void bootstrap();
