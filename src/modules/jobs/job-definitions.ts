/**
 * Every async job type, the queue it runs on and its limits. Separate queues per kind of work keep
 * a burst of videos from delaying renders. Feature modules add their job types here.
 */
export const QUEUES = [
  'render',
  'video',
  'voice',
  'import',
  'notify',
  'documents',
  'events',
  'control',
  'system',
] as const;
export type QueueName = (typeof QUEUES)[number];

export interface JobDefinition {
  queue: QueueName;
  /** Total tries including the first. */
  maxAttempts: number;
  /** Hard deadline from creation; the sweeper fails the job after it. */
  deadlineSeconds?: number;
  /** Per-attempt time limit for the handler. */
  attemptTimeoutSeconds: number;
  /** Tell the user who asked when it ends (in-app notification and push). */
  notifyOnFinish?: boolean;
}

export const JOB_DEFINITIONS = {
  /** Does nothing. Proves the pipeline end to end (tests, smoke checks after deploy). */
  'system.noop': { queue: 'system', maxAttempts: 3, attemptTimeoutSeconds: 30 },
  /** Night render of a scene through Replicate. Usually 10 to 60 s; retries resume the prediction. */
  'render.generate': {
    queue: 'render',
    maxAttempts: 3,
    attemptTimeoutSeconds: 240,
    deadlineSeconds: 900,
    notifyOnFinish: true,
  },
  /**
   * A design video: a motion clip from a night render (Replicate) or the contractor's avatar
   * presenting it (HeyGen). Usually 1 to 10 minutes; retries resume the provider's job.
   */
  'video.generate': {
    queue: 'video',
    maxAttempts: 3,
    attemptTimeoutSeconds: 1800,
    deadlineSeconds: 7200,
    notifyOnFinish: true,
  },
  /** Splits a spoken parts list and matches it to the catalog. Seconds; the LLM parser at most a minute. */
  'bom.voice_parse': {
    queue: 'voice',
    maxAttempts: 3,
    attemptTimeoutSeconds: 120,
    deadlineSeconds: 600,
  },
  /** Renders a branded PDF from a template and stores it. A few seconds. */
  'document.render': {
    queue: 'documents',
    maxAttempts: 3,
    attemptTimeoutSeconds: 60,
    deadlineSeconds: 900,
  },
  /** Sends one email or text to a client through SES or Twilio. */
  'message.send': {
    queue: 'notify',
    maxAttempts: 5,
    attemptTimeoutSeconds: 30,
    deadlineSeconds: 3600,
  },
  /** Reminds a client of an appointment by text or email (queues a message.send). */
  'appointment.remind': {
    queue: 'notify',
    maxAttempts: 5,
    attemptTimeoutSeconds: 30,
    deadlineSeconds: 3600,
  },
  /**
   * One client-care reminder: opens a due maintenance visit, renews or expires an ended term, or
   * tells the office a renewal or warranty end is coming (through domain events).
   */
  'care.remind': {
    queue: 'notify',
    maxAttempts: 5,
    attemptTimeoutSeconds: 60,
    deadlineSeconds: 86_400,
  },
  /**
   * Sends one command to a client's smart lighting controller through its maker's cloud (switch
   * zones, push schedules, ask for its state). Seconds; a person may be waiting, so few retries.
   */
  'controller.command': {
    queue: 'control',
    maxAttempts: 3,
    attemptTimeoutSeconds: 30,
    deadlineSeconds: 300,
  },
  /** Asks one controller whether it is online and how its zones are (the status scan). */
  'controller.check': {
    queue: 'control',
    maxAttempts: 2,
    attemptTimeoutSeconds: 30,
    deadlineSeconds: 600,
  },
  /**
   * Brings a linked CompanyCam project's new photos in. Seconds, or minutes for the first sync of
   * a big project; a retry carries on where the last attempt stopped.
   */
  'companycam.sync': {
    queue: 'import',
    maxAttempts: 5,
    attemptTimeoutSeconds: 900,
    deadlineSeconds: 7200,
  },
  /** Applies one Stripe webhook event (subscription changed, client paid, account verified). */
  'stripe.event': {
    queue: 'events',
    maxAttempts: 8,
    attemptTimeoutSeconds: 60,
    deadlineSeconds: 86_400,
  },
  /** Hands one domain event to one subscriber (see events/domain-events.ts). */
  'event.deliver': {
    queue: 'events',
    maxAttempts: 5,
    attemptTimeoutSeconds: 60,
    deadlineSeconds: 3600,
  },
  /** Written when a job with notifyOnFinish ends: in-app notification plus push. */
  'notify.job_finished': {
    queue: 'notify',
    maxAttempts: 5,
    attemptTimeoutSeconds: 30,
    deadlineSeconds: 3600,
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
