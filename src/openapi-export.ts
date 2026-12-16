import 'reflect-metadata';

import { writeFileSync } from 'node:fs';

import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module.js';
import { buildOpenApi } from './setup-app.js';

/** Writes openapi.json for client generation (Flutter, web). Needs the env of a dev setup. */
const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });

app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
writeFileSync('openapi.json', `${JSON.stringify(buildOpenApi(app), null, 2)}\n`);
await app.close();
process.stdout.write('Wrote openapi.json\n');
