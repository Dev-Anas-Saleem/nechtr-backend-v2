import { eq, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';

import { RequestContext } from '../src/common/request-context.js';
import { APP_ENV } from '../src/config/config.module.js';
import type { Env } from '../src/config/env.js';
import { jobs } from '../src/database/schema/index.js';
import { JobsService, type EnqueueInput, type JobRow } from '../src/modules/jobs/jobs.service.js';
import { JobSweeper } from '../src/modules/jobs/worker/job-sweeper.service.js';
import {
  createCompany,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

describe('job framework (outbox -> BullMQ -> worker -> job row)', () => {
  let t: TestApp;
  let owner: TestUser;
  let companyId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    owner = newUser();
    companyId = await createCompany(t, owner);
  });
  afterAll(() => t.close());

  /** Enqueues as a feature module would: inside a tenant transaction of the current company. */
  async function enqueue(input: EnqueueInput): Promise<JobRow> {
    const cls = t.app.get(ClsService);
    const context = t.app.get(RequestContext);
    const jobsService = t.app.get(JobsService);

    return cls.run(() => {
      context.setTenant({ companyId, role: 'owner' });

      return t.db.tenant((tx) => jobsService.enqueue(tx, input));
    });
  }

  async function finalJob(id: string): Promise<Record<string, unknown>> {
    return waitFor(
      async () => {
        const res = await t.http
          .get(`/v1/jobs/${id}`)
          .set({ ...owner.auth, 'X-Company-Id': companyId });

        return ['succeeded', 'failed', 'cancelled'].includes(res.body.status)
          ? res.body
          : undefined;
      },
      { timeoutMs: 20_000 },
    );
  }

  it('runs a job end to end', async () => {
    const job = await enqueue({ type: 'system.noop', payload: { echo: 'hi' } });
    const done = await finalJob(job.id);

    expect(done).toMatchObject({
      status: 'succeeded',
      attempts: 1,
      result: { ok: true, echo: 'hi' },
    });
  });

  it('retries a failing attempt with backoff', async () => {
    const job = await enqueue({ type: 'system.noop', payload: { failTimes: 1 } });
    const done = await finalJob(job.id);

    expect(done).toMatchObject({ status: 'succeeded', attempts: 2 });
  });

  it('does not retry a permanent failure', async () => {
    const job = await enqueue({ type: 'system.noop', payload: { failPermanently: true } });
    const done = await finalJob(job.id);

    expect(done).toMatchObject({ status: 'failed', attempts: 1, error: { code: 'noop_refused' } });
  });

  it('returns the same job for a repeated idempotency key', async () => {
    const first = await enqueue({ type: 'system.noop', idempotencyKey: 'tap-1' });
    const second = await enqueue({ type: 'system.noop', idempotencyKey: 'tap-1' });

    expect(second.id).toBe(first.id);
  });

  it("hides other companies' jobs", async () => {
    const job = await enqueue({ type: 'system.noop' });
    const other = newUser();
    const otherCompany = await createCompany(t, other);
    const res = await t.http
      .get(`/v1/jobs/${job.id}`)
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .expect(404);

    expect(res.body.code).toBe('job_not_found');
  });

  it('fails jobs past their deadline (sweeper)', async () => {
    const job = await enqueue({ type: 'system.noop' });

    await finalJob(job.id);
    // A job stuck in running past its deadline:
    await t.db.system((tx) =>
      tx
        .update(jobs)
        .set({ status: 'running', deadlineAt: sql`now() - interval '1 second'`, finishedAt: null })
        .where(eq(jobs.id, job.id)),
    );
    const result = await t.app.get(JobSweeper).sweep();

    expect(result.deadlineExceeded).toBeGreaterThanOrEqual(1);
    const [row] = await t.db.system((tx) => tx.select().from(jobs).where(eq(jobs.id, job.id)));

    expect(row).toMatchObject({ status: 'failed', error: { code: 'deadline_exceeded' } });
  });

  it('re-dispatches a queued job whose queue message was lost (sweeper)', async () => {
    // A queued job with no pending dispatch, last touched long ago: as if Redis lost the message.
    const job = await enqueue({ type: 'system.noop' });

    await finalJob(job.id);
    await t.db.system((tx) =>
      tx
        .update(jobs)
        .set({ status: 'queued', result: null, updatedAt: sql`now() - interval '1 hour'` })
        .where(eq(jobs.id, job.id)),
    );
    const result = await t.app.get(JobSweeper).sweep();

    expect(result.redispatched).toBeGreaterThanOrEqual(1);
    const done = await finalJob(job.id);

    expect(done).toMatchObject({ status: 'succeeded', attempts: 2 });
  });
  it('keeps a long attempt from looking stalled (heartbeat)', async () => {
    const env = t.app.get<Env>(APP_ENV);
    const stalledAfter = env.JOB_STALLED_AFTER_SECONDS;

    env.JOB_STALLED_AFTER_SECONDS = 1;

    try {
      const job = await enqueue({ type: 'system.noop', payload: { delayMs: 2500 } });

      await waitFor(async () => {
        const [row] = await t.db.system((tx) => tx.select().from(jobs).where(eq(jobs.id, job.id)));

        return row?.status === 'running' ? row : undefined;
      });
      // Well past the 1 s stall limit, but the runner keeps touching the row.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await t.app.get(JobSweeper).sweep();
      // Jobs left running by earlier test files may be swept; this one must not be.
      const [row] = await t.db.system((tx) => tx.select().from(jobs).where(eq(jobs.id, job.id)));

      expect(row).toMatchObject({ status: 'running', attempts: 1 });
      expect(await finalJob(job.id)).toMatchObject({ status: 'succeeded', attempts: 1 });
    } finally {
      env.JOB_STALLED_AFTER_SECONDS = stalledAfter;
    }
  });
});
