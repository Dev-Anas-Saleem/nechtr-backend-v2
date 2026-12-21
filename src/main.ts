import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module.js';
import { APP_ENV } from './config/config.module.js';
import { loadDotEnv } from './config/dotenv.js';
import type { Env } from './config/env.js';
import { setupApp } from './setup-app.js';

async function bootstrap(): Promise<void> {
  loadDotEnv();

  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });

  setupApp(app);
  const env = app.get<Env>(APP_ENV);

  if (!env.S3_BUCKET) {
    new Logger('Bootstrap').warn(
      'S3_BUCKET is not set, so photo uploads will fail. Locally: copy .env.example to .env and ' +
        'start the API from the repo folder.',
    );
  }

  await app.listen(env.PORT, '0.0.0.0');
}

await bootstrap();
