import type { IncomingMessage } from 'node:http';

import { Module } from '@nestjs/common';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule } from 'nestjs-pino';

import { CommonModule } from './common/common.module.js';
import { APP_ENV, ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';

/** Infrastructure shared by the API and worker processes. */
@Module({
  imports: [
    ConfigModule,
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        generateId: true,
        idGenerator: (req: IncomingMessage & { id?: string }) => req.id ?? '',
      },
    }),
    LoggerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: Env) => ({
        pinoHttp: {
          level: env.LOG_LEVEL,
          genReqId: (req: IncomingMessage & { id?: string }) => req.id ?? '',
          customProps: (
            req: IncomingMessage & { auth?: { userId: string; companyId?: string } },
          ) => ({
            userId: req.auth?.userId,
            companyId: req.auth?.companyId,
          }),
          redact: ['req.headers.authorization', 'req.headers.cookie'],
          autoLogging: {
            ignore: (req: IncomingMessage) => req.url?.startsWith('/health') ?? false,
          },
          transport: env.LOG_PRETTY
            ? { target: 'pino-pretty', options: { singleLine: true } }
            : undefined,
        },
      }),
    }),
    CommonModule,
    DatabaseModule,
  ],
})
export class CoreModule {}
