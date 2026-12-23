# Operations

## Environment variables

Validated at boot by `src/config/env.ts`; the process exits with a readable error if any are
wrong.

| Variable                                                 | Default                                             | Notes                                                                                                                                              |
| -------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                               | `development`                                       | `production` disables Swagger UI and dev auth                                                                                                      |
| `PORT`                                                   | `3000`                                              | API only                                                                                                                                           |
| `LOG_LEVEL` / `LOG_PRETTY`                               | `info` / `false`                                    | JSON logs in deployed environments                                                                                                                 |
| `CORS_ORIGINS`                                           | empty                                               | comma separated, e.g. the web app origin                                                                                                           |
| `OPENAPI_ENABLED`                                        | on outside production                               | serves `/docs` and `/docs/openapi.json`                                                                                                            |
| `DATABASE_URL`                                           | required                                            | as `nechtr_app`                                                                                                                                    |
| `DATABASE_SYSTEM_URL`                                    | required                                            | as `nechtr_system`                                                                                                                                 |
| `DATABASE_MIGRATION_URL`                                 | migrate only                                        | schema owner                                                                                                                                       |
| `DATABASE_POOL_MAX`                                      | `10`                                                | per process; system pool gets half                                                                                                                 |
| `REDIS_URL`                                              | required                                            |                                                                                                                                                    |
| `AUTH_MODE`                                              | `firebase`                                          | `dev` refused in production                                                                                                                        |
| `FIREBASE_PROJECT_ID`                                    | required for firebase                               | one Firebase project per environment                                                                                                               |
| `FIREBASE_SERVICE_ACCOUNT_JSON`                          | optional                                            | otherwise application default credentials                                                                                                          |
| `AWS_REGION`                                             | `us-east-1`                                         | media bucket region                                                                                                                                |
| `S3_BUCKET`                                              | required in production                              | media bucket                                                                                                                                       |
| `S3_ENDPOINT` / `S3_FORCE_PATH_STYLE`                    | unset / `false`                                     | only for a local S3 stand-in (S3Mock) in development                                                                                               |
| `S3_PUBLIC_ENDPOINT`                                     | unset                                               | endpoint used in presigned URLs when clients reach the store at another address (docker compose)                                                   |
| `MEDIA_UPLOAD_URL_TTL_SECONDS`                           | `900`                                               | presigned PUT lifetime                                                                                                                             |
| `MEDIA_DOWNLOAD_URL_TTL_SECONDS`                         | `3600`                                              | presigned GET lifetime                                                                                                                             |
| `MEDIA_MAX_UPLOAD_BYTES`                                 | `31457280` (30 MB)                                  | per photo                                                                                                                                          |
| `RENDER_PROVIDER`                                        | `replicate`                                         | `fake` copies the photo as the render (development only, refused in production)                                                                    |
| `REPLICATE_API_TOKEN`                                    | unset                                               | worker; without it renders fail with `provider_not_configured`                                                                                     |
| `REPLICATE_API_URL`                                      | `https://api.replicate.com/v1`                      |                                                                                                                                                    |
| `REPLICATE_RENDER_MODEL`                                 | `black-forest-labs/flux-kontext-pro`                | owner/name; inputs mapped in `replicate.client.ts`                                                                                                 |
| `REPLICATE_POLL_INTERVAL_MS`                             | `2000`                                              | status polling while a render runs                                                                                                                 |
| `VIDEO_PROVIDER`                                         | `replicate`                                         | `fake` stores a placeholder clip as a motion video (development only, refused in production)                                                       |
| `REPLICATE_VIDEO_MODEL`                                  | `kwaivgi/kling-v2.1`                                | owner/name of the image-to-video model; inputs mapped in `motion-video.ts`                                                                         |
| `AVATAR_PROVIDER`                                        | `heygen`                                            | `fake` stores a placeholder clip as a presenter video (development only, refused in production)                                                    |
| `HEYGEN_API_KEY`                                         | unset                                               | worker; without it presenter videos fail with `provider_not_configured`                                                                            |
| `HEYGEN_API_URL`                                         | `https://api.heygen.com`                            |                                                                                                                                                    |
| `VIDEO_POLL_INTERVAL_MS`                                 | `5000`                                              | status polling while a video is made                                                                                                               |
| `VIDEO_MAX_BYTES`                                        | `314572800` (300 MB)                                | largest finished video the worker stores                                                                                                           |
| `VOICE_PARSER`                                           | `rules`                                             | `anthropic` splits spoken parts lists with Claude, falling back to `rules` on any failure                                                          |
| `ANTHROPIC_API_KEY`                                      | unset                                               | worker; required when `VOICE_PARSER=anthropic`                                                                                                     |
| `VOICE_PARSER_MODEL`                                     | `claude-opus-5-5`                                   | Claude model for the voice parser                                                                                                                  |
| `PUSH_PROVIDER`                                          | `log`                                               | `fcm` sends push through Firebase Cloud Messaging (needs `FIREBASE_PROJECT_ID`)                                                                    |
| `CLIENT_LINK_SECRET`                                     | dev value                                           | signs homeowner link tokens; 32+ random characters, required in production; changing it breaks links already sent                                  |
| `CLIENT_LINK_BASE_URL`                                   | `http://localhost:3000/v1/public/links`             | where homeowner links point; the token is appended                                                                                                 |
| `CLIENT_LINK_TTL_DAYS`                                   | `30`                                                | how long a link works unless the sender picks another time                                                                                         |
| `PUBLIC_RATE_LIMIT_PER_MINUTE`                           | `60`                                                | requests per minute per IP on public routes                                                                                                        |
| `PUBLIC_API_BASE_URL`                                    | `http://localhost:3000`                             | the API's public address, used in website form and calendar feed addresses; set it to the real domain in production                                |
| `LEAD_FORM_RATE_LIMIT_PER_MINUTE`                        | `20`                                                | website form posts per minute per form, on top of the per-IP limit                                                                                 |
| `TRUST_PROXY_HOPS`                                       | `0`                                                 | set `1` behind the load balancer so rate limits see the client's IP                                                                                |
| `EMAIL_PROVIDER`                                         | `log`                                               | `ses` sends email through Amazon SES (task role needs `ses:SendEmail`)                                                                             |
| `EMAIL_FROM`                                             | `no-reply@nechtr.local`                             | sender address, verified in SES; the company name is the display name                                                                              |
| `SMS_PROVIDER`                                           | `log`                                               | `twilio` sends texts (needs the three `TWILIO_*` values)                                                                                           |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | unset                                               | Twilio credentials; `TWILIO_FROM` is a number or a messaging service SID                                                                           |
| `STRIPE_PROVIDER`                                        | `stripe`                                            | `fake` returns fake Stripe ids and links (development only, refused in production)                                                                 |
| `STRIPE_SECRET_KEY`                                      | unset                                               | without it billing and online payments answer 503 `payments_not_configured`                                                                        |
| `STRIPE_WEBHOOK_SECRET`                                  | unset                                               | signing secret of the platform webhook endpoint (subscriptions)                                                                                    |
| `STRIPE_CONNECT_WEBHOOK_SECRET`                          | unset                                               | signing secret of the Connect webhook endpoint (accounts, client payments)                                                                         |
| `STRIPE_CONNECT_COUNTRY`                                 | `US`                                                | country of new connected accounts                                                                                                                  |
| `PAYMENTS_PLATFORM_FEE_BPS`                              | `0`                                                 | Nechtr's fee on online client payments, in basis points (100 = 1%)                                                                                 |
| `BILLING_TRIAL_DAYS` / `BILLING_TRIAL_PLAN`              | `14` / `pro`                                        | the free trial every new company starts with                                                                                                       |
| `WEB_APP_URL`                                            | `http://localhost:5173`                             | web app address; Stripe sends users back to its settings pages, and team invite links open `/invite/{token}` there                                 |
| `TEAM_INVITE_TTL_DAYS`                                   | `7`                                                 | how long a team invite works; resending starts it again                                                                                            |
| `COMPANYCAM_PROVIDER`                                    | `companycam`                                        | `fake` is a made-up account with two projects (development only, refused in production)                                                            |
| `COMPANYCAM_CLIENT_ID`, `COMPANYCAM_CLIENT_SECRET`       | unset                                               | from the application registered in CompanyCam; without them its routes answer 503 `companycam_not_configured`                                      |
| `COMPANYCAM_REDIRECT_URI`                                | `WEB_APP_URL` + `/settings/integrations/companycam` | must match the application's redirect address exactly                                                                                              |
| `COMPANYCAM_URL`                                         | `https://app.companycam.com`                        | sign-in and API                                                                                                                                    |
| `COMPANYCAM_SYNC_INTERVAL_MS`                            | `3600000`                                           | worker; how often it looks for photos the webhooks missed                                                                                          |
| `COMPANYCAM_MAX_PHOTOS_PER_PROJECT`                      | `500`                                               | newest first                                                                                                                                       |
| `INTEGRATIONS_SECRET`                                    | dev value                                           | encrypts connected accounts' tokens; 32+ random characters, required in production with CompanyCam; changing it means every company connects again |
| `JOB_DEFAULT_DEADLINE_SECONDS`                           | `900`                                               | hard deadline per job                                                                                                                              |
| `JOB_STALLED_AFTER_SECONDS`                              | `300`                                               | running with no update → sweeper steps in                                                                                                          |
| `JOB_DISPATCH_LOST_AFTER_SECONDS`                        | `120`                                               | queued with no pending dispatch → redispatch                                                                                                       |
| `OUTBOX_POLL_INTERVAL_MS`                                | `1000`                                              |                                                                                                                                                    |
| `SWEEPER_INTERVAL_MS`                                    | `30000`                                             |                                                                                                                                                    |
| `APPOINTMENT_REMINDER_INTERVAL_MS`                       | `60000`                                             | worker; how often it looks for client reminders that are due                                                                                       |
| `CARE_REMINDER_INTERVAL_MS`                              | `3600000`                                           | worker; how often it looks for care reminders (visits due, renewals, warranties ending)                                                            |
| `CONTROL_STATUS_INTERVAL_MS`                             | `900000`                                            | worker; how often it asks each linked smart controller whether it is online (offline and back online notify the office)                            |
| `ACCOUNT_DELETION_INTERVAL_MS`                           | `30000`                                             | worker; how often it finishes deleted accounts and closed companies                                                                                |
| `COMPANY_ERASE_AFTER_DAYS`                               | `30`                                                | how long a closed company can be restored before it is erased (0 to 90); shown to people before they confirm                                       |
| `SUPPORT_EMAIL`                                          | dev value                                           | required in production; reports of AI content go here, and it is the contact address in account deletion emails and pages                          |
| `WORKER_CONCURRENCY`                                     | `5`                                                 | per queue, per worker process                                                                                                                      |

AWS credentials come from the default chain: the ECS task role in AWS (it needs `s3:PutObject`,
`s3:GetObject` and `s3:DeleteObject` on the media bucket's objects, and `s3:ListBucket` on the bucket
itself so the worker can erase a closed company's files), or `AWS_PROFILE` / access keys locally.
The bucket needs a CORS rule allowing `PUT` from the web app origin.

Secrets (database passwords, Firebase credentials, provider keys) come from the secrets store,
never from the image or the repository.

## Stripe

Turn on Connect, create the plan prices, add the two webhook endpoints (both to
`/v1/webhooks/stripe`) and set the secrets above. The steps and the events each endpoint needs
are in [billing and payments](architecture/billing-and-payments.md#setting-it-up-for-real).

## App store pages

Give Google Play `<PUBLIC_API_BASE_URL>/v1/public/account-deletion` as the account deletion address
(Play Console, App content, Data safety). It needs `EMAIL_PROVIDER=ses` to send the links. Someone
must read `SUPPORT_EMAIL` every day: both stores expect reports to be acted on quickly.

The Firebase service account needs permission to delete users (role Firebase Authentication Admin).

If the bucket keeps old versions of objects, add a lifecycle rule that expires noncurrent versions,
and keep database backups no longer than the privacy policy says: erasing does not reach into them.

The privacy policy must name the AI services and what they get; the list is in
[AI permissions](architecture/ai-permissions.md#what-a-person-can-allow). Changing
`REPLICATE_RENDER_MODEL` or `REPLICATE_VIDEO_MODEL` to another owner asks every user again.

## Database roles in a new environment

Migrations create `nechtr_app` and `nechtr_system` without LOGIN if they are missing. Give them
LOGIN and passwords from the secrets store once per environment, as the RDS master user:

```sql
ALTER ROLE nechtr_app LOGIN PASSWORD '<from secrets store>';
ALTER ROLE nechtr_system LOGIN BYPASSRLS PASSWORD '<from secrets store>';
```

(`scripts/db/roles.sql` does the same with fixed passwords, for local and CI use only.)
Use RDS Proxy or PgBouncer in transaction mode in front of the database; `set_config(..., true)`
is transaction-scoped, so it is safe with transaction pooling.

## Deploy order

1. Run the image with `node dist/database/migrate.js` (one task, must succeed).
2. Roll out API tasks (`node dist/main.js`); health checks: `/health/live` for liveness,
   `/health/ready` for the load balancer.
3. Roll out worker tasks (`node dist/worker.js`). On SIGTERM the worker stops taking jobs and
   waits for running attempts (up to 25 s, then aborts them; the sweeper requeues anything cut off).
   Give tasks a stop timeout of at least 30 s.

Migrations must stay backward compatible with the previous release (expand, then contract), since
old tasks keep running during a rolling deploy.

## Monitoring hooks already in place

- Every log line is JSON with `req.id`, and `userId` / `companyId` when known. The
  `Authorization` header and cookies are redacted.
- Job runner logs `Job succeeded`, `Job failed`, `Job attempt failed; retry scheduled`.
- Sweeper logs `Sweeper recovered jobs` with counts whenever it fixes something; alert on it.
