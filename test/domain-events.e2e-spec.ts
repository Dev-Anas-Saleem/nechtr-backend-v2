import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import { jobs, outbox } from '../src/database/schema/index.js';
import {
  OnDomainEvent,
  type DomainEvent,
  type DomainEventSubscriber,
} from '../src/modules/jobs/events/domain-events.js';
import { createCompany, createTestApp, newUser, userId, waitFor, type TestApp } from './helpers.js';

const received: DomainEvent[] = [];
let failuresLeft = 0;

@Injectable()
@OnDomainEvent(['project.stage_changed', 'customer.created'])
class RecordingSubscriber implements DomainEventSubscriber {
  handle(event: DomainEvent): Promise<Record<string, unknown>> {
    if (failuresLeft > 0) {
      failuresLeft--;

      return Promise.reject(new Error('flaky subscriber'));
    }

    received.push(event);

    return Promise.resolve({ seen: event.type });
  }
}

@Injectable()
@OnDomainEvent(['project.stage_changed'])
class SecondSubscriber implements DomainEventSubscriber {
  handle(): Promise<void> {
    return Promise.resolve();
  }
}

describe('domain events', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let ownerId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true, providers: [RecordingSubscriber, SecondSubscriber] });
    const owner = newUser();

    companyId = await createCompany(t, owner);
    ownerId = await userId(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
  });
  afterAll(() => t.close());

  it('publishes a stage change once, to every subscriber, with who did it', async () => {
    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Stage test' })
      .expect(201);
    const id = project.body.id as string;

    expect(project.body.stage).toBe('design');

    const won = await t.http
      .patch(`/v1/projects/${id}`)
      .set(headers)
      .send({ version: 1, stage: 'won' })
      .expect(200);

    expect(won.body.stage).toBe('won');
    expect(new Date(won.body.stageChangedAt).getTime()).toBeGreaterThan(
      new Date(project.body.stageChangedAt).getTime(),
    );

    // Renaming without a stage change publishes nothing.
    await t.http.patch(`/v1/projects/${id}`).set(headers).send({ version: 2, name: 'Renamed' });

    const event = await waitFor(async () =>
      received.find((e) => e.type === 'project.stage_changed' && e.projectId === id),
    );

    expect(event).toMatchObject({
      companyId,
      actorUserId: ownerId,
      data: { projectId: id, from: 'design', to: 'won' },
    });

    const deliveries = await waitFor(async () => {
      const rows = await t.db.system((tx) =>
        tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.companyId, companyId), eq(jobs.type, 'event.deliver'))),
      );
      const forThis = rows.filter((row) => JSON.stringify(row.payload).includes(event.id));

      return forThis.length === 2 && forThis.every((row) => row.status === 'succeeded')
        ? forThis
        : undefined;
    });

    expect(
      deliveries.map((row) => (row.payload as { subscriber: string }).subscriber).sort(),
    ).toEqual(['RecordingSubscriber', 'SecondSubscriber']);
    expect(received.filter((e) => e.id === event.id)).toHaveLength(1);
  });

  it('retries a failing subscriber through the job table', async () => {
    failuresLeft = 1;

    const created = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({ name: 'Retry Ray' })
      .expect(201);

    const event = await waitFor(
      async () =>
        received.find(
          (e) =>
            e.type === 'customer.created' &&
            (e as DomainEvent<'customer.created'>).data.customerId === created.body.id,
        ),
      { timeoutMs: 20_000 },
    );
    const [delivery] = await t.db.system((tx) =>
      tx
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.type, 'event.deliver'),
            eq(jobs.idempotencyKey, `event:${event.id}:RecordingSubscriber`),
          ),
        ),
    );

    expect(delivery).toMatchObject({ status: 'succeeded', attempts: 2 });
  }, 30_000);

  it('does not publish when the change rolls back', async () => {
    const before = await t.db.system((tx) =>
      tx.select().from(outbox).where(eq(outbox.topic, 'domain.event')),
    );

    // A stale version fails the update after nothing was written.
    const project = await t.http.post('/v1/projects').set(headers).send({ name: 'x' }).expect(201);

    await t.http
      .patch(`/v1/projects/${project.body.id}`)
      .set(headers)
      .send({ version: 7, stage: 'lost' })
      .expect(409);

    const after = await t.db.system((tx) =>
      tx.select().from(outbox).where(eq(outbox.topic, 'domain.event')),
    );

    expect(after.length).toBe(before.length);
  });
});
