import { HttpStatus, ValidationPipe, VersioningType, type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';

import { AppError } from './common/errors/app-error.js';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter.js';
import { newId } from './common/ids.js';
import { APP_ENV } from './config/config.module.js';
import type { Env } from './config/env.js';

const REQUEST_ID = /^[\w.-]{1,128}$/;

/** HTTP setup shared by main.ts and the e2e tests, so tests exercise the real pipeline. */
export function setupApp(app: INestApplication): void {
  const env = app.get<Env>(APP_ENV);

  // Request id first, so logs, the request context and error bodies all share it.
  app.use((req: Request & { id?: string }, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];

    req.id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : newId();
    res.setHeader('X-Request-Id', req.id);
    next();
  });

  if (env.TRUST_PROXY_HOPS > 0) {
    // Behind a load balancer: req.ip is the client's, which public rate limits count by.
    (app.getHttpAdapter().getInstance() as { set: (key: string, value: number) => void }).set(
      'trust proxy',
      env.TRUST_PROXY_HOPS,
    );
  }

  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS, exposedHeaders: ['X-Request-Id'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation_failed',
          'Request validation failed',
          {
            errors: errors.map((error) => ({
              field: error.property,
              messages: Object.values(error.constraints ?? {}),
            })),
          },
        ),
    }),
  );
  app.enableShutdownHooks();

  if (env.OPENAPI_ENABLED) {
    SwaggerModule.setup('docs', app, () => buildOpenApi(app), {
      jsonDocumentUrl: 'docs/openapi.json',
    });
  }
}

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Nechtr API')
    .setDescription(
      'Backend API for the Nechtr mobile and web apps. Errors use RFC 9457 problem details with a stable `code`.',
    )
    .setVersion('1')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'Firebase ID token' })
    .build();

  return SwaggerModule.createDocument(app, config);
}
