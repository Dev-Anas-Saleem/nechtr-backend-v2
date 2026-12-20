import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { jobs } from '../../database/schema/index.js';
import type { JobFinishedPayload } from '../jobs/job-follow-ups.js';
import { JobHandlerFor, type JobContext, type JobHandler } from '../jobs/job-handler.js';
import type { PushMessage } from './push-sender.js';
import { UserNotifier } from './user-notifier.js';

type FinishedJobRow = typeof jobs.$inferSelect;

/**
 * Tells the user who started a job how it ended (feature 9): one in-app notification and a push
 * to each of their devices. Retries never duplicate the notification (unique on job_id) and do not
 * push again once a push went out.
 */
@Injectable()
@JobHandlerFor('notify.job_finished')
export class JobFinishedHandler implements JobHandler<JobFinishedPayload> {
  constructor(private readonly notifier: UserNotifier) {}

  async handle(ctx: JobContext<JobFinishedPayload>): Promise<Record<string, unknown>> {
    const [finished] = await ctx.tenant((tx) =>
      tx.select().from(jobs).where(eq(jobs.id, ctx.job.payload.jobId)),
    );

    if (!finished?.requestedBy) {
      return { notified: false, reason: 'no requester' };
    }

    const message = describe(finished);

    if (!message) {
      return { notified: false, reason: 'no message for this job type' };
    }

    const result = await this.notifier.notify(ctx, {
      companyId: finished.companyId,
      userId: finished.requestedBy,
      jobId: finished.id,
      ...message,
    });

    return { ...result };
  }
}

interface Message extends PushMessage {
  type: string;
}

/** The words for each kind of finished job. Add a case when a new job type sets notifyOnFinish. */
export function describe(job: FinishedJobRow): Message | null {
  const payload = job.payload as Record<string, string>;

  switch (job.type) {
    case 'render.generate': {
      const data = {
        projectId: payload.projectId ?? '',
        sceneId: payload.sceneId ?? '',
        renderId: payload.renderId ?? '',
      };

      return job.status === 'succeeded'
        ? {
            type: 'render.succeeded',
            title: 'Your night render is ready',
            body: 'Tap to see the design lit up.',
            data,
          }
        : {
            type: 'render.failed',
            title: 'Your night render did not finish',
            body: 'Something went wrong while rendering. Try again from the scene.',
            data,
          };
    }

    case 'video.generate': {
      const data = {
        projectId: payload.projectId ?? '',
        renderId: payload.renderId ?? '',
        videoId: payload.videoId ?? '',
        kind: payload.kind ?? '',
      };
      const what = payload.kind === 'presenter' ? 'presentation video' : 'design video';

      return job.status === 'succeeded'
        ? {
            type: 'video.succeeded',
            title: `Your ${what} is ready`,
            body:
              payload.kind === 'presenter'
                ? 'Tap to watch it before you share it with the client.'
                : 'Tap to watch the design come to life.',
            data,
          }
        : {
            type: 'video.failed',
            title: `Your ${what} did not finish`,
            body: 'Something went wrong while making the video. Try again from the render.',
            data,
          };
    }

    default:
      return null;
  }
}
