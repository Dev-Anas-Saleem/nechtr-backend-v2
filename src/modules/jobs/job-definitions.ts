/**
 * Every async job type, the queue it runs on and its limits. Separate queues per kind of work keep
 * a burst of videos from delaying renders. Feature modules add their job types here.
 */
export const QUEUES = ['render', 'video', 'voice', 'import', 'notify', 'system'] as const;
export type QueueName = (typeof QUEUES)[number];

export interface JobDefinition {
  queue: QueueName;
  /** Total tries including the first. */
  maxAttempts: number;
  /** Hard deadline from creation; the sweeper fails the job after it. */
  deadlineSeconds?: number;
  /** Per-attempt time limit for the handler. */
  attemptTimeoutSeconds: number;
}

export const JOB_DEFINITIONS = {
  /** Does nothing. Proves the pipeline end to end (tests, smoke checks after deploy). */
  'system.noop': { queue: 'system', maxAttempts: 3, attemptTimeoutSeconds: 30 },
  /** Night render of a scene through Replicate. Usually 10 to 60 s; retries resume the prediction. */
  'render.generate': {
    queue: 'render',
    maxAttempts: 3,
    attemptTimeoutSeconds: 300,
    deadlineSeconds: 900,
  },
} as const satisfies Record<string, JobDefinition>;

export type JobType = keyof typeof JOB_DEFINITIONS;

export function getJobDefinition(type: string): JobDefinition | undefined {
  return (JOB_DEFINITIONS as Record<string, JobDefinition>)[type];
}

/** Exponential backoff between attempts: 5 s, 10 s, 20 s ... capped at 5 minutes. */
export function retryDelayMs(attemptsSoFar: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attemptsSoFar - 1), 300_000);
}

export const JOB_DISPATCH_TOPIC = 'job.dispatch';

export interface JobDispatchPayload {
  jobId: string;
  type: string;
  queue: QueueName;
  /** Attempts already made when this dispatch was written (for logs). */
  attempts: number;
}
