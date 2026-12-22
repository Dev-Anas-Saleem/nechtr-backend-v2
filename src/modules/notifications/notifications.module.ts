import { Module } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { AuditModule } from '../audit/audit.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { CareReminderNotifier } from './care-reminder.subscriber.js';
import { EmailSender, LogEmailSender, SesEmailSender } from './channels/email-sender.js';
import { LogSmsSender, SmsSender, TwilioSmsSender } from './channels/sms-sender.js';
import { ClientViewedNotifier } from './client-viewed.subscriber.js';
import { ControllerStatusNotifier } from './controller-status.subscriber.js';
import { JobFinishedHandler } from './job-finished.handler.js';
import { LeadArrivedNotifier } from './lead-arrived.subscriber.js';
import { MemberJoinedNotifier } from './member-joined.subscriber.js';
import { MessageSendHandler } from './message-send.handler.js';
import { MessagesController } from './messages.controller.js';
import { MessagesService } from './messages.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { OrderDeliveredNotifier } from './order-delivered.subscriber.js';
import { PaymentReceivedNotifier } from './payment-received.subscriber.js';
import { ProposalOutcomeNotifier } from './proposal-outcome.subscriber.js';
import { FcmPushSender, LogPushSender, PushSender } from './push-sender.js';
import { UserNotifier } from './user-notifier.js';

/**
 * In-app notifications and device registration for push (feature 9), and email and texts to
 * clients, who don't have the app.
 */
@Module({
  imports: [AuditModule, JobsModule],
  controllers: [NotificationsController, MessagesController],
  providers: [NotificationsService, MessagesService],
  exports: [MessagesService],
})
export class NotificationsModule {}

/**
 * Worker side: notifications and pushes for finished jobs, client views, proposal outcomes,
 * website leads, online payments, delivered supplier orders, client care and new
 * team members; sends messages.
 */
@Module({
  providers: [
    JobFinishedHandler,
    ClientViewedNotifier,
    ProposalOutcomeNotifier,
    LeadArrivedNotifier,
    PaymentReceivedNotifier,
    OrderDeliveredNotifier,
    CareReminderNotifier,
    ControllerStatusNotifier,
    MemberJoinedNotifier,
    MessageSendHandler,
    UserNotifier,
    {
      provide: PushSender,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.PUSH_PROVIDER === 'fcm' ? new FcmPushSender(env) : new LogPushSender(),
    },
    {
      provide: EmailSender,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.EMAIL_PROVIDER === 'ses' ? new SesEmailSender(env) : new LogEmailSender(),
    },
    {
      provide: SmsSender,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.SMS_PROVIDER === 'twilio' ? new TwilioSmsSender(env) : new LogSmsSender(),
    },
  ],
})
export class NotificationsWorkerModule {}
