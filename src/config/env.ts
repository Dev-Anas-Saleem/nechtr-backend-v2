import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const DEV_INTEGRATIONS_SECRET = 'development-only-integrations-secret-do-not-use';

const DEV_CLIENT_LINK_SECRET = 'development-only-client-link-secret-do-not-use';

/**
 * Every environment variable the backend reads. The process refuses to start if any value is
 * missing or malformed, so a bad deploy fails at boot instead of at the first request.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    LOG_PRETTY: bool.default(false),
    CORS_ORIGINS: list,
    OPENAPI_ENABLED: bool.optional(),

    /** Connection for request handling. Uses the nechtr_app role, which is subject to RLS. */
    DATABASE_URL: z.url(),
    /** Connection for platform work (worker relay, sweeper, admin). Uses nechtr_system (BYPASSRLS). */
    DATABASE_SYSTEM_URL: z.url(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

    REDIS_URL: z.url(),

    /** `dev` accepts unsigned `dev:<uid>[:<email>]` tokens and is refused in production. */
    AUTH_MODE: z.enum(['firebase', 'dev']).default('firebase'),
    FIREBASE_PROJECT_ID: z.string().min(1).optional(),
    /** Optional service account JSON. Without it, Google application default credentials are used. */
    FIREBASE_SERVICE_ACCOUNT_JSON: z.string().min(1).optional(),

    /** Media bucket. Credentials come from the default AWS chain (the ECS task role in AWS). */
    AWS_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(1).optional(),
    /** Only for S3-compatible stores in development (S3Mock, MinIO, LocalStack). */
    S3_ENDPOINT: z.url().optional(),
    /**
     * Endpoint put in presigned URLs, when clients reach the store at another address than the
     * server does (the API in docker compose talks to http://s3:9090, a phone uses localhost).
     */
    S3_PUBLIC_ENDPOINT: z.url().optional(),
    S3_FORCE_PATH_STYLE: bool.default(false),
    MEDIA_UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    MEDIA_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
    MEDIA_MAX_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(30 * 1024 * 1024),

    /**
     * `replicate` makes real night renders. `fake` (development only) skips the AI and stores a
     * copy of the photo as the render, so the whole flow can be tried without a Replicate key.
     */
    RENDER_PROVIDER: z.enum(['replicate', 'fake']).default('replicate'),
    /** Replicate (render provider). Without a token, render jobs fail with provider_not_configured. */
    REPLICATE_API_TOKEN: z.string().min(1).optional(),
    REPLICATE_API_URL: z.url().default('https://api.replicate.com/v1'),
    /** An image-editing model, as owner/name. Its input schema is mapped in replicate-render.ts. */
    REPLICATE_RENDER_MODEL: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/)
      .default('black-forest-labs/flux-kontext-pro'),
    REPLICATE_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),

    /**
     * Design videos. `replicate` turns a night render into a short motion clip; `fake`
     * (development only) stores a tiny placeholder clip, so the flow works without a key.
     */
    VIDEO_PROVIDER: z.enum(['replicate', 'fake']).default('replicate'),
    /** An image-to-video model, as owner/name. Its input schema is mapped in motion-video.ts. */
    REPLICATE_VIDEO_MODEL: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/)
      .default('kwaivgi/kling-v2.1'),
    /**
     * Presenter videos (the contractor's AI avatar). `heygen` calls HeyGen; `fake` (development
     * only) stores the placeholder clip.
     */
    AVATAR_PROVIDER: z.enum(['heygen', 'fake']).default('heygen'),
    /** HeyGen API key. Without it, presenter video jobs fail with provider_not_configured. */
    HEYGEN_API_KEY: z.string().min(1).optional(),
    HEYGEN_API_URL: z.url().default('https://api.heygen.com'),
    /** How often a video job asks its provider whether the video is done. */
    VIDEO_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(5000),
    /** Largest finished video the worker will store. */
    VIDEO_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(300 * 1024 * 1024),

    /**
     * How a spoken parts list is split into quantities and phrases. `rules` is plain code and
     * free; `anthropic` asks Claude, which copes better with rambling speech, and falls back to
     * `rules` if the call fails.
     */
    VOICE_PARSER: z.enum(['rules', 'anthropic']).default('rules'),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    VOICE_PARSER_MODEL: z.string().min(1).default('claude-opus-5-5'),

    /** `fcm` sends push notifications through Firebase Cloud Messaging; `log` only logs them. */
    PUSH_PROVIDER: z.enum(['fcm', 'log']).default('log'),

    /**
     * Signs the tokens in links sent to homeowners. At least 32 characters; changing it breaks
     * every link already sent. The development default is refused in production.
     */
    CLIENT_LINK_SECRET: z.string().min(32).default(DEV_CLIENT_LINK_SECRET),
    /**
     * Where homeowner links point; the token is appended. Defaults to the API's own public route,
     * which redirects a browser to the PDF. The web app's client page replaces it later.
     */
    CLIENT_LINK_BASE_URL: z.url().default('http://localhost:3000/v1/public/links'),
    CLIENT_LINK_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /**
     * The API's public address, for addresses handed to the outside world: website lead form
     * posts and calendar feeds.
     */
    PUBLIC_API_BASE_URL: z.url().default('http://localhost:3000'),
    /** Website form posts per minute per form, on top of the per-IP public limit. */
    LEAD_FORM_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
    /** How often the worker looks for appointment reminders that are due. */
    APPOINTMENT_REMINDER_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
    /** How often the worker looks for due service visits, renewals and ending warranties. */
    CARE_REMINDER_INTERVAL_MS: z.coerce.number().int().positive().default(3_600_000),
    /** How often the worker asks each linked smart controller whether it is online. */
    CONTROL_STATUS_INTERVAL_MS: z.coerce.number().int().positive().default(900_000),
    /** How long a team invite's link works. */
    TEAM_INVITE_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    /** How long a closed company can still be restored before everything it holds is erased. */
    COMPANY_ERASE_AFTER_DAYS: z.coerce.number().int().min(0).max(90).default(30),
    /** How often the worker finishes deleted accounts and closed companies. */
    ACCOUNT_DELETION_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
    /**
     * Where users reach Nechtr (shown on the account deletion page and in its emails) and where
     * reports of AI content are sent. Required in production.
     */
    SUPPORT_EMAIL: z.email().optional(),
    /** Requests per minute per IP address on public (no sign-in) routes. */
    PUBLIC_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),
    /** Proxies in front of the API (1 behind an AWS load balancer), so req.ip is the client's. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),

    /** `ses` sends email through Amazon SES; `log` only logs it. */
    EMAIL_PROVIDER: z.enum(['ses', 'log']).default('log'),
    /** Sender address, verified in SES. The company name is shown as the sender's name. */
    EMAIL_FROM: z.email().default('no-reply@nechtr.local'),
    /** `twilio` sends texts through Twilio; `log` only logs them. */
    SMS_PROVIDER: z.enum(['twilio', 'log']).default('log'),
    TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    /** The Twilio number (E.164) or messaging service SID (MG...) texts come from. */
    TWILIO_FROM: z.string().min(1).optional(),
    TWILIO_API_URL: z.url().default('https://api.twilio.com'),

    /**
     * Stripe: Nechtr's own subscriptions (Stripe Billing) and contractors' client payments
     * (Stripe Connect). `fake` (development only) makes made-up checkout links, so the flow can be
     * tried without a Stripe account; payments then arrive as signed test webhooks.
     */
    STRIPE_PROVIDER: z.enum(['stripe', 'fake']).default('stripe'),
    /** Secret key (sk_live_... or sk_test_...). Without it, billing and payment routes answer 503. */
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    /** Signing secret of the platform webhook endpoint (whsec_...). */
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    /** Signing secret of the Connect webhook endpoint (events on contractors' accounts). */
    STRIPE_CONNECT_WEBHOOK_SECRET: z.string().min(1).optional(),
    /** Two-letter country new contractor payment accounts are opened in. */
    STRIPE_CONNECT_COUNTRY: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .default('US'),
    /**
     * Nechtr's cut of each client payment, in basis points (100 = 1%). 0 until the pricing is
     * decided; the contractor always pays Stripe's own processing fee.
     */
    PAYMENTS_PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(1000).default(0),
    /** Length of the free trial every new company starts with, and the plan it trials. */
    BILLING_TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
    BILLING_TRIAL_PLAN: z.string().min(1).default('pro'),
    /**
     * The contractor web app; Stripe sends people back here after checkout and onboarding, and
     * team invites open here (`/invite/{token}`).
     */
    WEB_APP_URL: z.url().default('http://localhost:5173'),

    /**
     * CompanyCam photo sync. `fake` (development only) is a made-up account with two projects, so
     * the flow can be tried without one.
     */
    COMPANYCAM_PROVIDER: z.enum(['companycam', 'fake']).default('companycam'),
    /**
     * From the application registered in CompanyCam (Integrations > Applications). Without them
     * the CompanyCam routes answer 503 companycam_not_configured.
     */
    COMPANYCAM_CLIENT_ID: z.string().min(1).optional(),
    COMPANYCAM_CLIENT_SECRET: z.string().min(1).optional(),
    /**
     * Where CompanyCam sends people back, exactly as registered on the application. Defaults to
     * /settings/integrations/companycam in the web app.
     */
    COMPANYCAM_REDIRECT_URI: z.url().optional(),
    /** Serves both sign-in and the API. */
    COMPANYCAM_URL: z.url().default('https://app.companycam.com'),
    /** How often the worker looks for photos the webhooks missed. */
    COMPANYCAM_SYNC_INTERVAL_MS: z.coerce.number().int().positive().default(3_600_000),
    /** The most photos one project takes in, newest first. */
    COMPANYCAM_MAX_PHOTOS_PER_PROJECT: z.coerce.number().int().positive().default(500),
    /**
     * Encrypts the tokens of connected accounts (CompanyCam) in the database. At least 32
     * characters; changing it means every company has to connect again.
     */
    INTEGRATIONS_SECRET: z.string().min(32).default(DEV_INTEGRATIONS_SECRET),

    JOB_DEFAULT_DEADLINE_SECONDS: z.coerce.number().int().positive().default(900),
    JOB_STALLED_AFTER_SECONDS: z.coerce.number().int().positive().default(300),
    JOB_DISPATCH_LOST_AFTER_SECONDS: z.coerce.number().int().positive().default(120),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
    SWEEPER_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.AUTH_MODE === 'dev') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_MODE'],
        message: 'AUTH_MODE=dev is not allowed in production',
      });
    }

    if (env.NODE_ENV === 'production' && !env.S3_BUCKET) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_BUCKET'],
        message: 'S3_BUCKET is required in production',
      });
    }

    if (env.NODE_ENV === 'production' && !env.SUPPORT_EMAIL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SUPPORT_EMAIL'],
        message: 'SUPPORT_EMAIL is required in production (reports of AI content go there)',
      });
    }

    if (env.NODE_ENV === 'production' && env.RENDER_PROVIDER === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['RENDER_PROVIDER'],
        message: 'RENDER_PROVIDER=fake is not allowed in production',
      });
    }

    for (const key of ['VIDEO_PROVIDER', 'AVATAR_PROVIDER'] as const) {
      if (env.NODE_ENV === 'production' && env[key] === 'fake') {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key}=fake is not allowed in production`,
        });
      }
    }

    if (env.NODE_ENV === 'production' && env.STRIPE_PROVIDER === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_PROVIDER'],
        message: 'STRIPE_PROVIDER=fake is not allowed in production',
      });
    }

    if (env.NODE_ENV === 'production' && env.COMPANYCAM_PROVIDER === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['COMPANYCAM_PROVIDER'],
        message: 'COMPANYCAM_PROVIDER=fake is not allowed in production',
      });
    }

    if (Boolean(env.COMPANYCAM_CLIENT_ID) !== Boolean(env.COMPANYCAM_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['COMPANYCAM_CLIENT_SECRET'],
        message: 'Set COMPANYCAM_CLIENT_ID and COMPANYCAM_CLIENT_SECRET together',
      });
    }

    if (
      env.NODE_ENV === 'production' &&
      env.COMPANYCAM_CLIENT_ID &&
      env.INTEGRATIONS_SECRET === DEV_INTEGRATIONS_SECRET
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['INTEGRATIONS_SECRET'],
        message: 'Set a random INTEGRATIONS_SECRET in production before turning on CompanyCam',
      });
    }

    if (env.NODE_ENV === 'production' && env.CLIENT_LINK_SECRET === DEV_CLIENT_LINK_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLIENT_LINK_SECRET'],
        message: 'Set a random CLIENT_LINK_SECRET in production',
      });
    }

    if (
      env.SMS_PROVIDER === 'twilio' &&
      (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['TWILIO_ACCOUNT_SID'],
        message:
          'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM are required for SMS_PROVIDER=twilio',
      });
    }

    if (env.VOICE_PARSER === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'ANTHROPIC_API_KEY is required when VOICE_PARSER=anthropic',
      });
    }

    if (env.PUSH_PROVIDER === 'fcm' && !env.FIREBASE_PROJECT_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['FIREBASE_PROJECT_ID'],
        message: 'FIREBASE_PROJECT_ID is required when PUSH_PROVIDER=fcm',
      });
    }

    if (env.AUTH_MODE === 'firebase' && !env.FIREBASE_PROJECT_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['FIREBASE_PROJECT_ID'],
        message: 'FIREBASE_PROJECT_ID is required when AUTH_MODE=firebase',
      });
    }
  })
  .transform((env) => ({
    ...env,
    SUPPORT_EMAIL: env.SUPPORT_EMAIL ?? 'support@nechtr.local',
    OPENAPI_ENABLED: env.OPENAPI_ENABLED ?? env.NODE_ENV !== 'production',
  }));

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }

  return result.data;
}
