import { Module } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { FakeStripeGateway, StripeGateway, StripeSdkGateway } from './stripe.gateway.js';

/** The Stripe adapter, shared by billing (subscriptions) and payments (Connect). */
@Module({
  providers: [
    {
      provide: StripeGateway,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.STRIPE_PROVIDER === 'fake'
          ? new FakeStripeGateway(env.WEB_APP_URL)
          : new StripeSdkGateway(env),
    },
  ],
  exports: [StripeGateway],
})
export class StripeModule {}
