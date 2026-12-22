/** Defaults for e2e tests. Override any of them with real environment variables (CI does). */
export const TEST_ENV_DEFAULTS: Record<string, string> = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  AUTH_MODE: 'dev',
  DATABASE_URL: 'postgres://nechtr_app:nechtr_app@localhost:5432/nechtr_test',
  DATABASE_SYSTEM_URL: 'postgres://nechtr_system:nechtr_system@localhost:5432/nechtr_test',
  DATABASE_MIGRATION_URL: 'postgres://postgres:postgres@localhost:5432/nechtr_test',
  REDIS_URL: 'redis://localhost:6379/1',
  OUTBOX_POLL_INTERVAL_MS: '100',
  SWEEPER_INTERVAL_MS: '3600000',
  APPOINTMENT_REMINDER_INTERVAL_MS: '3600000',
  CARE_REMINDER_INTERVAL_MS: '3600000',
  CONTROL_STATUS_INTERVAL_MS: '3600000',
  COMPANYCAM_SYNC_INTERVAL_MS: '3600000',
  ACCOUNT_DELETION_INTERVAL_MS: '3600000',
  SUPPORT_EMAIL: 'support@nechtr.test',
  WORKER_CONCURRENCY: '2',
  REPLICATE_POLL_INTERVAL_MS: '20',
  VIDEO_POLL_INTERVAL_MS: '20',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_platform',
  STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_test_connect',
};

export function applyTestEnv(): void {
  for (const [key, value] of Object.entries(TEST_ENV_DEFAULTS)) {
    process.env[key] ??= value;
  }
}
