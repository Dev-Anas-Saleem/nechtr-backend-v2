import type { Tx } from '../../database/database.service.js';
import type { JobStatus } from '../../database/schema/index.js';
import { getJobDefinition } from './job-definitions.js';
import { insertQueuedJob } from './job-insert.js';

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

  const payload: JobFinishedPayload = { jobId: job.id, status: job.status };

  await insertQueuedJob(tx, {
    companyId: job.companyId,
    type: 'notify.job_finished',
    payload: { ...payload },
    idempotencyKey: `job.finished:${job.id}`,
  });
}
