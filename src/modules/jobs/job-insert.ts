import { newId } from '../../common/ids.js';
import type { Tx } from '../../database/database.service.js';
import { jobs, outbox } from '../../database/schema/index.js';
import {
  getJobDefinition,
  JOB_DISPATCH_TOPIC,
  type JobDispatchPayload,
  type JobType,
} from './job-definitions.js';

export interface QueuedJobInput {
  companyId: string;
  type: JobType;
  payload: Record<string, unknown>;
  /** Unique per company: a second insert with the same key does nothing. */
  idempotencyKey: string;
  requestedBy?: string | null;
}

/**
 * Inserts a queued job and its dispatch outbox row, for work the worker starts by itself (follow
 * ups, event deliveries). Returns undefined when a job with the same idempotency key exists.
 */
export async function insertQueuedJob(
  tx: Tx,
  input: QueuedJobInput,
): Promise<typeof jobs.$inferSelect | undefined> {
  const definition = getJobDefinition(input.type)!;
  const [job] = await tx
    .insert(jobs)
    .values({
      id: newId(),
      companyId: input.companyId,
      type: input.type,
      queue: definition.queue,
      payload: input.payload,
      maxAttempts: definition.maxAttempts,
      idempotencyKey: input.idempotencyKey,
      requestedBy: input.requestedBy ?? null,
      deadlineAt: new Date(Date.now() + (definition.deadlineSeconds ?? 3600) * 1000),
    })
    .onConflictDoNothing()
    .returning();

  if (!job) {
    return undefined;
  }

  const dispatch: JobDispatchPayload = {
    jobId: job.id,
    type: job.type,
    queue: definition.queue,
    attempts: 0,
  };

  await tx.insert(outbox).values({
    id: newId(),
    companyId: input.companyId,
    topic: JOB_DISPATCH_TOPIC,
    payload: { ...dispatch },
  });

  return job;
}
