import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/**
 * Applies pending SQL migrations from ./drizzle. Runs as the migration owner
 * (DATABASE_MIGRATION_URL), never as the app role. In deploys it runs once, before new tasks start.
 */
export async function runMigrations(connectionString: string): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrationsFolder = path.resolve(here, '../../drizzle');
  const pool = new pg.Pool({ connectionString, max: 1 });

  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}

const isEntryPoint =
  process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isEntryPoint) {
  const url = process.env.DATABASE_MIGRATION_URL;

  if (!url) {
    process.stderr.write('DATABASE_MIGRATION_URL is required\n');
    process.exit(1);
  }

  runMigrations(url)
    .then(() => process.stdout.write('Migrations applied\n'))
    .catch((error: unknown) => {
      process.stderr.write(`Migration failed: ${String(error)}\n`);
      process.exit(1);
    });
}
