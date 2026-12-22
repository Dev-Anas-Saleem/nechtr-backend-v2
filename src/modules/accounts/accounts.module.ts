import { Module } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { AuditModule } from '../audit/audit.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { CompanyCamModule } from '../companycam/companycam.module.js';
import {
  DevSignInAccounts,
  FirebaseSignInAccounts,
  SignInAccounts,
} from '../identity/sign-in-accounts.js';
import { MediaModule } from '../media/media.module.js';
import { EmailModule } from '../notifications/channels/email.module.js';
import { StripeModule } from '../stripe/stripe.module.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AccountDeletionWorker } from './account-deletion.worker.js';
import { AccountDeletionController, CompanyClosuresController } from './accounts.controller.js';
import { CompanyClosuresService } from './company-closures.service.js';
import { PublicAccountDeletionController } from './public-account-deletion.controller.js';
import { WebAccountDeletionService } from './web-account-deletion.service.js';

/** Deleting an account, in the app or on the web, and closing the companies it leaves behind. */
@Module({
  imports: [AuditModule, EmailModule],
  controllers: [
    AccountDeletionController,
    PublicAccountDeletionController,
    CompanyClosuresController,
  ],
  providers: [AccountDeletionService, CompanyClosuresService, WebAccountDeletionService],
})
export class AccountsModule {}

/** Worker side: removes the sign-in, sends the emails, and erases closed companies when due. */
@Module({
  imports: [AuditModule, BillingModule, CompanyCamModule, EmailModule, MediaModule, StripeModule],
  providers: [
    AccountDeletionWorker,
    {
      provide: SignInAccounts,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.AUTH_MODE === 'dev' ? new DevSignInAccounts() : new FirebaseSignInAccounts(env),
    },
  ],
  exports: [AccountDeletionWorker],
})
export class AccountsWorkerModule {}
