import { randomUUID } from 'node:crypto';

import type { INestApplication, Provider } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';

import { AppModule } from '../src/app.module.js';
import { newId } from '../src/common/ids.js';
import { DatabaseService } from '../src/database/database.service.js';
import {
  companyMemberships,
  fixtureBrands,
  fixtures,
  users,
} from '../src/database/schema/index.js';
import { AccountsWorkerModule } from '../src/modules/accounts/accounts.module.js';
import type { CompanyRole, PlatformRole } from '../src/modules/authz/permissions.js';
import { BomWorkerModule } from '../src/modules/bom/bom.module.js';
import { CareWorkerModule } from '../src/modules/care/care.module.js';
import { CompanyCamWorkerModule } from '../src/modules/companycam/companycam.module.js';
import { ControlsWorkerModule } from '../src/modules/controls/controls.module.js';
import { DocumentsWorkerModule } from '../src/modules/documents/documents.module.js';
import { HandoversWorkerModule } from '../src/modules/handovers/handovers.module.js';
import { JobsWorkerModule } from '../src/modules/jobs/jobs-worker.module.js';
import { ObjectStorage } from '../src/modules/media/object-storage.js';
import { EmailSender } from '../src/modules/notifications/channels/email-sender.js';
import { SmsSender } from '../src/modules/notifications/channels/sms-sender.js';
import { NotificationsWorkerModule } from '../src/modules/notifications/notifications.module.js';
import { PushSender } from '../src/modules/notifications/push-sender.js';
import { OrdersWorkerModule } from '../src/modules/orders/orders.module.js';
import { PaymentsWorkerModule } from '../src/modules/payments/payments.module.js';
import { PlanWorkerModule } from '../src/modules/plan/plan.module.js';
import { ProposalsWorkerModule } from '../src/modules/proposals/proposals.module.js';
import { RenderingWorkerModule } from '../src/modules/rendering/rendering.module.js';
import { ReplicateClient } from '../src/modules/rendering/replicate.client.js';
import { SchedulingWorkerModule } from '../src/modules/scheduling/scheduling.module.js';
import { signStripeWebhook } from '../src/modules/stripe/stripe-webhook.js';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway.js';
import { HeyGenClient } from '../src/modules/videos/heygen.client.js';
import { VideosWorkerModule } from '../src/modules/videos/videos.module.js';
import { WebhooksWorkerModule } from '../src/modules/webhooks/webhooks.module.js';
import { setupApp } from '../src/setup-app.js';
import { FakeHeyGenClient } from './fakes/fake-heygen.js';
import { FakeEmailSender, FakeSmsSender } from './fakes/fake-message-senders.js';
import { FakePushSender } from './fakes/fake-push-sender.js';
import { FakeReplicateClient } from './fakes/fake-replicate.js';
import { FakeStripe } from './fakes/fake-stripe.js';
import { MemoryObjectStorage } from './fakes/memory-object-storage.js';

export interface TestApp {
  app: INestApplication;
  db: DatabaseService;
  http: ReturnType<typeof request>;
  /** Stands in for S3 in every e2e test. */
  storage: MemoryObjectStorage;
  /** Stands in for Replicate in every e2e test. */
  replicate: FakeReplicateClient;
  /** Stands in for HeyGen in every e2e test. */
  heygen: FakeHeyGenClient;
  /** Records pushes the worker sends. */
  push: FakePushSender;
  /** Records emails and texts the worker sends. */
  email: FakeEmailSender;
  sms: FakeSmsSender;
  /** Stands in for Stripe; webhooks are sent with `sendStripeEvent`. */
  stripe: FakeStripe;
  close: () => Promise<void>;
}

/** The real API (and optionally the worker) in one process, against the test database. */
export async function createTestApp(
  options: { worker?: boolean; providers?: Provider[] } = {},
): Promise<TestApp> {
  const storage = new MemoryObjectStorage();
  const replicate = new FakeReplicateClient();
  const heygen = new FakeHeyGenClient();
  const push = new FakePushSender();
  const email = new FakeEmailSender();
  const sms = new FakeSmsSender();
  const stripe = new FakeStripe();
  const moduleRef = await Test.createTestingModule({
    imports: options.worker
      ? [
          AppModule,
          JobsWorkerModule,
          RenderingWorkerModule,
          NotificationsWorkerModule,
          BomWorkerModule,
          DocumentsWorkerModule,
          ProposalsWorkerModule,
          PlanWorkerModule,
          SchedulingWorkerModule,
          VideosWorkerModule,
          PaymentsWorkerModule,
          OrdersWorkerModule,
          HandoversWorkerModule,
          CareWorkerModule,
          ControlsWorkerModule,
          CompanyCamWorkerModule,
          WebhooksWorkerModule,
          AccountsWorkerModule,
        ]
      : [AppModule],
    providers: options.providers ?? [],
  })
    .overrideProvider(ObjectStorage)
    .useValue(storage)
    .overrideProvider(ReplicateClient)
    .useValue(replicate)
    .overrideProvider(HeyGenClient)
    .useValue(heygen)
    .overrideProvider(PushSender)
    .useValue(push)
    .overrideProvider(EmailSender)
    .useValue(email)
    .overrideProvider(SmsSender)
    .useValue(sms)
    .overrideProvider(StripeGateway)
    .useValue(stripe)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false, rawBody: true });

  setupApp(app);
  await app.init();

  return {
    app,
    db: app.get(DatabaseService),
    http: request(app.getHttpServer()),
    storage,
    replicate,
    heygen,
    push,
    email,
    sms,
    stripe,
    close: () => app.close(),
  };
}

export interface TestUser {
  uid: string;
  token: string;
  auth: { Authorization: string };
}

export function newUser(): TestUser {
  const uid = `test-${randomUUID()}`;
  const token = `dev:${uid}:${uid}@example.com`;

  return { uid, token, auth: { Authorization: `Bearer ${token}` } };
}

/** Signs a user in (creating their record) and creates a company they own. */
export async function createCompany(t: TestApp, user: TestUser, name = 'Glow Co'): Promise<string> {
  const res = await t.http.post('/v1/companies').set(user.auth).send({ name }).expect(201);

  return (res.body as { id: string }).id;
}

export async function userId(t: TestApp, user: TestUser): Promise<string> {
  await t.http.get('/v1/me').set(user.auth).expect(200);
  const [row] = await t.db.system((tx) =>
    tx.select().from(users).where(eq(users.firebaseUid, user.uid)),
  );

  return row!.id;
}

export async function addMember(
  t: TestApp,
  companyId: string,
  user: TestUser,
  role: CompanyRole,
): Promise<void> {
  const id = await userId(t, user);

  await t.db.system((tx) =>
    tx.insert(companyMemberships).values({ id: newId(), companyId, userId: id, role }),
  );
}

/** Says yes to every AI feature on offer, as someone does in the app before their first render. */
export async function allowAi(t: TestApp, user: TestUser): Promise<void> {
  const res = await t.http.get('/v1/me/ai-permissions').set(user.auth).expect(200);

  for (const item of res.body as { feature: string; disclosureVersion: string }[]) {
    await t.http
      .post(`/v1/me/ai-permissions/${item.feature}/allow`)
      .set(user.auth)
      .send({ disclosureVersion: item.disclosureVersion })
      .expect(200);
  }
}

export async function setPlatformRole(
  t: TestApp,
  user: TestUser,
  role: PlatformRole,
): Promise<void> {
  const id = await userId(t, user);

  await t.db.system((tx) => tx.update(users).set({ platformRole: role }).where(eq(users.id, id)));
}

export async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  { timeoutMs = 10_000, intervalMs = 100 } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const value = await probe();

    if (value !== undefined) {
      return value;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`Condition not met within ${timeoutMs} ms`);
}

/** Adds a brand and an active fixture straight to the catalog (as staff would). */
export async function createCatalogFixture(
  t: TestApp,
  values: Partial<typeof fixtures.$inferInsert> = {},
): Promise<string> {
  const brandId = newId();
  const fixtureId = newId();

  await t.db.system(async (tx) => {
    await tx.insert(fixtureBrands).values({ id: brandId, name: `Test brand ${brandId}` });
    await tx.insert(fixtures).values({
      id: fixtureId,
      brandId,
      model: `M-${fixtureId.slice(-6)}`,
      name: 'Brass bullet spot',
      fixtureType: 'spot',
      beamType: 'narrow_flood',
      beamAngleDeg: 35,
      colorTempK: 2700,
      ...values,
    });
  });

  return fixtureId;
}

/** A project with one scene whose photo is uploaded and chosen. */
export async function createSceneWithPhoto(
  t: TestApp,
  headers: Record<string, string>,
): Promise<{ projectId: string; sceneId: string; photoId: string }> {
  const project = await t.http.post('/v1/projects').set(headers).send({ name: 'Job' }).expect(201);
  const projectId = (project.body as { id: string }).id;
  const scene = await t.http
    .post(`/v1/projects/${projectId}/scenes`)
    .set(headers)
    .send({ name: 'Front yard' })
    .expect(201);
  const sceneId = (scene.body as { id: string }).id;
  const upload = await t.http
    .post(`/v1/projects/${projectId}/media/uploads`)
    .set(headers)
    .send({ contentType: 'image/jpeg', byteSize: 1000, width: 4000, height: 3000 })
    .expect(201);
  const { media, upload: put } = upload.body as { media: { id: string }; upload: { url: string } };

  t.storage.simulateUpload(new URL(put.url).pathname.slice(1), 1000, 'image/jpeg');
  await t.http
    .post(`/v1/projects/${projectId}/media/${media.id}/complete`)
    .set(headers)
    .expect(200);
  await t.http
    .put(`/v1/projects/${projectId}/scenes/${sceneId}/photo`)
    .set(headers)
    .send({ mediaId: media.id, version: 1 })
    .expect(200);

  return { projectId, sceneId, photoId: media.id };
}

let stripeEventSequence = 0;

/**
 * Sends a signed Stripe webhook to the API, as Stripe would. `account` makes it a Connect event
 * (signed with the Connect endpoint's secret). Returns the response body.
 */
export async function sendStripeEvent(
  t: TestApp,
  type: string,
  object: Record<string, unknown>,
  options: { account?: string; id?: string; created?: Date } = {},
): Promise<{ received: boolean; handled: boolean; duplicate?: boolean }> {
  stripeEventSequence += 1;
  const payload = JSON.stringify({
    id: options.id ?? `evt_test_${Date.now().toString(36)}_${stripeEventSequence}`,
    object: 'event',
    type,
    account: options.account,
    livemode: false,
    created: Math.floor((options.created ?? new Date()).getTime() / 1000),
    data: { object },
  });
  const secret = options.account
    ? process.env.STRIPE_CONNECT_WEBHOOK_SECRET!
    : process.env.STRIPE_WEBHOOK_SECRET!;
  const res = await t.http
    .post('/v1/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', signStripeWebhook(payload, secret))
    .send(payload)
    .expect(200);

  return res.body as { received: boolean; handled: boolean; duplicate?: boolean };
}
