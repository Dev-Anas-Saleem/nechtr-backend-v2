import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module.js';
import { APP_ENV } from './config/config.module.js';
import { loadDotEnv } from './config/dotenv.js';
import type { Env } from './config/env.js';
import { setupApp } from './setup-app.js';

async function bootstrap(): Promise<void> {
  loadDotEnv();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  setupApp(app);
  const env = app.get<Env>(APP_ENV);

  await app.listen(env.PORT, '0.0.0.0');
}

await bootstrap();
