import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';

import { AppModule } from '../src/app.module.js';
import { newId } from '../src/common/ids.js';
import { DatabaseService } from '../src/database/database.service.js';
import { companyMemberships, users } from '../src/database/schema/index.js';
import type { CompanyRole, PlatformRole } from '../src/modules/authz/permissions.js';
import { JobsWorkerModule } from '../src/modules/jobs/jobs-worker.module.js';
import { ObjectStorage } from '../src/modules/media/object-storage.js';
import { setupApp } from '../src/setup-app.js';
import { MemoryObjectStorage } from './fakes/memory-object-storage.js';

export interface TestApp {
  app: INestApplication;
  db: DatabaseService;
  http: ReturnType<typeof request>;
  /** Stands in for S3 in every e2e test. */
  storage: MemoryObjectStorage;
  close: () => Promise<void>;
}

/** The real API (and optionally the worker) in one process, against the test database. */
export async function createTestApp(options: { worker?: boolean } = {}): Promise<TestApp> {
  const storage = new MemoryObjectStorage();
  const moduleRef = await Test.createTestingModule({
    imports: options.worker ? [AppModule, JobsWorkerModule] : [AppModule],
  })
    .overrideProvider(ObjectStorage)
    .useValue(storage)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });

  setupApp(app);
  await app.init();

  return {
    app,
    db: app.get(DatabaseService),
    http: request(app.getHttpServer()),
    storage,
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
