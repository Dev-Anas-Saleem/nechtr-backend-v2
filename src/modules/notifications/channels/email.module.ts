import { Module } from '@nestjs/common';

import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { EmailSender, LogEmailSender, SesEmailSender } from './email-sender.js';

/** The email channel by itself, for the worker and for the few emails the API sends directly. */
@Module({
  providers: [
    {
      provide: EmailSender,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.EMAIL_PROVIDER === 'ses' ? new SesEmailSender(env) : new LogEmailSender(),
    },
  ],
  exports: [EmailSender],
})
export class EmailModule {}
