import { newId } from '../../common/ids.js';
import type { Tx } from '../../database/database.service.js';
import { jobs, outbox, type JobStatus } from '../../database/schema/index.js';
import {
  getJobDefinition,
  JOB_DISPATCH_TOPIC,
  type JobDispatchPayload,
} from './job-definitions.js';

export interface FinishedJob {
  id: string;
  companyId: string;
  type: string;
  status: JobStatus;
}

export interface JobFinishedPayload {
  jobId: string;
  status: JobStatus;
}

/**
 * Called in the same transaction that moves a job to its final state (runner or sweeper). For
 * job types with `notifyOnFinish`, queues one `notify.job_finished` job. Its idempotency key is
 * the finished job's id, so this can run twice for the same job and still queue it once.
 */
export async function queueJobFinishedFollowUps(tx: Tx, job: FinishedJob): Promise<void> {
  if (!getJobDefinition(job.type)?.notifyOnFinish) {
    return;
  }

  const definition = getJobDefinition('notify.job_finished')!;
  const payload: JobFinishedPayload = { jobId: job.id, status: job.status };
  const [followUp] = await tx
    .insert(jobs)
    .values({
      id: newId(),
      companyId: job.companyId,
      type: 'notify.job_finished',
      queue: definition.queue,
      payload: { ...payload },
      maxAttempts: definition.maxAttempts,
      idempotencyKey: `job.finished:${job.id}`,
      deadlineAt: new Date(Date.now() + (definition.deadlineSeconds ?? 3600) * 1000),
    })
    .onConflictDoNothing()
    .returning();

  if (!followUp) {
    return;
  }

  const dispatch: JobDispatchPayload = {
    jobId: followUp.id,
    type: followUp.type,
    queue: definition.queue,
    attempts: 0,
  };

  await tx.insert(outbox).values({
    id: newId(),
    companyId: job.companyId,
    topic: JOB_DISPATCH_TOPIC,
    payload: { ...dispatch },
  });
}
