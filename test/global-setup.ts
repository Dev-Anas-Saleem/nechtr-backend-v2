import { readFileSync } from 'node:fs';

import { Redis } from 'ioredis';
import pg from 'pg';

import { runMigrations } from '../src/database/migrate.js';
import { applyTestEnv } from './test-env.js';

/** Creates the test database if needed, the app roles, applies migrations and empties Redis. */
export default async function globalSetup(): Promise<void> {
  applyTestEnv();
  const migrationUrl = new URL(process.env.DATABASE_MIGRATION_URL!);
  const dbName = migrationUrl.pathname.slice(1);
  const adminUrl = new URL(migrationUrl);

  adminUrl.pathname = '/postgres';

  const admin = new pg.Client({ connectionString: adminUrl.toString() });

  await admin.connect();

  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      dbName,
    ]);

    if (!rowCount) {
      await admin.query(`CREATE DATABASE "${dbName}"`);
    }

    await admin.query(readFileSync('scripts/db/roles.sql', 'utf8'));
  } finally {
    await admin.end();
  }

  await runMigrations(migrationUrl.toString());

  const redis = new Redis(process.env.REDIS_URL!);

  await redis.flushdb();
  await redis.quit();
}
