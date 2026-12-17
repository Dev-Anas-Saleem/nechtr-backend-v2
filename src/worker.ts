import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

import { loadDotEnv } from './config/dotenv.js';
import { WorkerModule } from './worker.module.js';

async function bootstrap(): Promise<void> {
  loadDotEnv();

  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });

  app.useLogger(app.get(Logger));
  // SIGTERM from the orchestrator: stop taking jobs, finish running attempts, then exit.
  app.enableShutdownHooks();
  await app.init();
}

await bootstrap();
