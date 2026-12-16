import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_MIGRATION_URL ?? 'postgres://postgres:postgres@localhost:5432/nechtr',
  },
  strict: true,
  verbose: true,
});
