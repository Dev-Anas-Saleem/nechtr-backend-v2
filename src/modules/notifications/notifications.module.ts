import { Module } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { JobFinishedHandler } from './job-finished.handler.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { FcmPushSender, LogPushSender, PushSender } from './push-sender.js';

/** In-app notifications and device registration for push (feature 9). */
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
})
export class NotificationsModule {}

/** Worker side: turns finished jobs into notifications and pushes. */
@Module({
  providers: [
    JobFinishedHandler,
    {
      provide: PushSender,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.PUSH_PROVIDER === 'fcm' ? new FcmPushSender(env) : new LogPushSender(),
    },
  ],
})
export class NotificationsWorkerModule {}
