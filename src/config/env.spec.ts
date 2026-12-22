import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgres://nechtr_app:pw@localhost:5432/nechtr',
  DATABASE_SYSTEM_URL: 'postgres://nechtr_system:pw@localhost:5432/nechtr',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({ ...base, AUTH_MODE: 'dev' });

    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.OPENAPI_ENABLED).toBe(true);
    expect(env.CORS_ORIGINS).toEqual([]);
  });

  it('parses lists and booleans', () => {
    const env = loadEnv({
      ...base,
      AUTH_MODE: 'dev',
      CORS_ORIGINS: 'https://app.nechtr.com, https://admin.nechtr.com',
      LOG_PRETTY: 'true',
    });

    expect(env.CORS_ORIGINS).toEqual(['https://app.nechtr.com', 'https://admin.nechtr.com']);
    expect(env.LOG_PRETTY).toBe(true);
  });

  it('refuses dev auth in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', AUTH_MODE: 'dev' })).toThrow(
      /AUTH_MODE=dev is not allowed in production/,
    );
  });

  it('refuses the development link secret in production', () => {
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'p',
        S3_BUCKET: 'b',
      }),
    ).toThrow(/CLIENT_LINK_SECRET/);
  });

  it('requires Twilio credentials for SMS_PROVIDER=twilio', () => {
    expect(() => loadEnv({ ...base, AUTH_MODE: 'dev', SMS_PROVIDER: 'twilio' })).toThrow(
      /TWILIO_ACCOUNT_SID/,
    );
  });

  it('requires a Firebase project id in firebase mode', () => {
    expect(() => loadEnv({ ...base, AUTH_MODE: 'firebase' })).toThrow(/FIREBASE_PROJECT_ID/);
  });

  it('disables OpenAPI by default in production', () => {
    const env = loadEnv({
      ...base,
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'nechtr-prod',
      S3_BUCKET: 'nechtr-media-prod',
      CLIENT_LINK_SECRET: 'x'.repeat(48),
      SUPPORT_EMAIL: 'support@nechtr.example',
    });

    expect(env.OPENAPI_ENABLED).toBe(false);
  });

  it('requires a real support address in production', () => {
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'nechtr-prod',
        S3_BUCKET: 'nechtr-media-prod',
        CLIENT_LINK_SECRET: 'x'.repeat(48),
      }),
    ).toThrow(/SUPPORT_EMAIL/);
  });

  it('refuses fake renders in production', () => {
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'nechtr-prod',
        S3_BUCKET: 'nechtr-media-prod',
        RENDER_PROVIDER: 'fake',
      }),
    ).toThrow(/RENDER_PROVIDER=fake/);
  });

  it('requires a media bucket in production', () => {
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', FIREBASE_PROJECT_ID: 'nechtr-prod' }),
    ).toThrow(/S3_BUCKET/);
  });

  it('reports missing required values', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });
});
