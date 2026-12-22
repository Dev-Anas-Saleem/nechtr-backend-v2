import { HttpStatus } from '@nestjs/common';
import Stripe from 'stripe';

import { AppError } from '../../common/errors/app-error.js';
import type { Env } from '../../config/env.js';

/** A hosted Stripe page to send someone to. */
export interface StripeLink {
  id: string;
  url: string;
}

export interface CustomerInput {
  name: string;
  email: string | null;
  metadata: Record<string, string>;
}

export interface SubscriptionCheckoutInput {
  customerId: string;
  priceId: string;
  /** Carries an unused trial over into the paid subscription. */
  trialEnd: Date | null;
  successUrl: string;
  cancelUrl: string;
  /** Copied onto the checkout session and the subscription it makes. */
  metadata: Record<string, string>;
}

export interface ConnectedAccountInput {
  email: string | null;
  country: string;
  businessName: string;
  metadata: Record<string, string>;
}

export interface PaymentCheckoutInput {
  /** The contractor's connected account the money goes to. */
  accountId: string;
  amountCents: number;
  /** ISO 4217, any case. */
  currency: string;
  /** The line the client sees on the payment page and their statement summary. */
  description: string;
  /** Nechtr's cut, kept by the platform. */
  applicationFeeCents: number;
  customerEmail: string | null;
  successUrl: string;
  cancelUrl: string;
  /** Copied onto the session and its payment intent. */
  metadata: Record<string, string>;
}

/**
 * Everything Nechtr asks of Stripe, so tests and local development can stand in for it. Only
 * creates things; what happens next (paid, cancelled, account verified) comes back as webhooks.
 */
export abstract class StripeGateway {
  abstract createCustomer(input: CustomerInput, idempotencyKey: string): Promise<string>;

  abstract createSubscriptionCheckout(input: SubscriptionCheckoutInput): Promise<StripeLink>;

  /** Stripe's customer portal: change card, plan or cancel, see Nechtr invoices. */
  abstract createBillingPortal(customerId: string, returnUrl: string): Promise<string>;

  abstract createConnectedAccount(
    input: ConnectedAccountInput,
    idempotencyKey: string,
  ): Promise<string>;

  /** Stripe-hosted onboarding for a connected account (identity, bank account). */
  abstract createAccountLink(
    accountId: string,
    refreshUrl: string,
    returnUrl: string,
  ): Promise<string>;

  /** A Stripe Checkout page for one client payment, paid out to the contractor. */
  abstract createPaymentCheckout(
    input: PaymentCheckoutInput,
    idempotencyKey: string,
  ): Promise<StripeLink>;

  /** Ends a subscription now, with no refund. One that already ended, or is gone, is fine. */
  abstract cancelSubscription(subscriptionId: string): Promise<void>;

  /** Deletes a customer with their saved cards. Stripe keeps its own payment records. */
  abstract deleteCustomer(customerId: string): Promise<void>;
}

function notConfigured(): AppError {
  return new AppError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'payments_not_configured',
    'Payments are not set up on this server yet',
  );
}

/** Real Stripe, through the official SDK. */
export class StripeSdkGateway extends StripeGateway {
  private readonly client: Stripe | null;

  constructor(env: Env) {
    super();
    this.client = env.STRIPE_SECRET_KEY
      ? new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 20_000 })
      : null;
  }

  async createCustomer(input: CustomerInput, idempotencyKey: string): Promise<string> {
    const customer = await this.call((stripe) =>
      stripe.customers.create(
        { name: input.name, email: input.email ?? undefined, metadata: input.metadata },
        { idempotencyKey },
      ),
    );

    return customer.id;
  }

  async createSubscriptionCheckout(input: SubscriptionCheckoutInput): Promise<StripeLink> {
    const trialEnd =
      input.trialEnd && input.trialEnd.getTime() > Date.now() + 48 * 3600_000
        ? Math.floor(input.trialEnd.getTime() / 1000)
        : undefined;
    const session = await this.call((stripe) =>
      stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: input.customerId,
        line_items: [{ price: input.priceId, quantity: 1 }],
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        allow_promotion_codes: true,
        metadata: input.metadata,
        subscription_data: { metadata: input.metadata, trial_end: trialEnd },
      }),
    );

    return { id: session.id, url: session.url! };
  }

  async createBillingPortal(customerId: string, returnUrl: string): Promise<string> {
    const session = await this.call((stripe) =>
      stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl }),
    );

    return session.url;
  }

  async createConnectedAccount(
    input: ConnectedAccountInput,
    idempotencyKey: string,
  ): Promise<string> {
    // Standard-style: the contractor owns the Stripe account and its full dashboard, pays
    // Stripe's processing fees and handles disputes; Stripe collects what it needs to verify them.
    const account = await this.call((stripe) =>
      stripe.accounts.create(
        {
          country: input.country,
          email: input.email ?? undefined,
          business_profile: { name: input.businessName },
          controller: {
            fees: { payer: 'account' },
            losses: { payments: 'stripe' },
            requirement_collection: 'stripe',
            stripe_dashboard: { type: 'full' },
          },
          metadata: input.metadata,
        },
        { idempotencyKey },
      ),
    );

    return account.id;
  }

  async createAccountLink(
    accountId: string,
    refreshUrl: string,
    returnUrl: string,
  ): Promise<string> {
    const link = await this.call((stripe) =>
      stripe.accountLinks.create({
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: 'account_onboarding',
      }),
    );

    return link.url;
  }

  async createPaymentCheckout(
    input: PaymentCheckoutInput,
    idempotencyKey: string,
  ): Promise<StripeLink> {
    // A direct charge on the contractor's own account: they are the merchant of record and pay
    // Stripe's fee; Nechtr's fee (if any) moves to the platform as an application fee.
    const session = await this.call((stripe) =>
      stripe.checkout.sessions.create(
        {
          mode: 'payment',
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: input.currency.toLowerCase(),
                unit_amount: input.amountCents,
                product_data: { name: input.description },
              },
            },
          ],
          customer_email: input.customerEmail ?? undefined,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          metadata: input.metadata,
          payment_intent_data: {
            application_fee_amount:
              input.applicationFeeCents > 0 ? input.applicationFeeCents : undefined,
            description: input.description,
            metadata: input.metadata,
          },
        },
        { idempotencyKey, stripeAccount: input.accountId },
      ),
    );

    return { id: session.id, url: session.url! };
  }

  async cancelSubscription(subscriptionId: string): Promise<void> {
    await this.callUnlessGone((stripe) => stripe.subscriptions.cancel(subscriptionId));
  }

  async deleteCustomer(customerId: string): Promise<void> {
    await this.callUnlessGone((stripe) => stripe.customers.del(customerId));
  }

  private async callUnlessGone(fn: (stripe: Stripe) => Promise<unknown>): Promise<void> {
    await this.call(async (stripe) => {
      try {
        await fn(stripe);
      } catch (error) {
        if (!(error instanceof Stripe.errors.StripeError && error.code === 'resource_missing')) {
          throw error;
        }
      }
    });
  }

  private async call<T>(fn: (stripe: Stripe) => Promise<T>): Promise<T> {
    if (!this.client) {
      throw notConfigured();
    }

    try {
      return await fn(this.client);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeError) {
        throw new AppError(HttpStatus.BAD_GATEWAY, 'stripe_error', error.message, {
          stripeCode: error.code ?? null,
          stripeRequestId: error.requestId ?? null,
        });
      }

      throw error;
    }
  }
}

/**
 * Local development without a Stripe account: made-up ids and links. Nothing is charged; the
 * smoke test completes payments by sending signed test webhooks (see scripts/smoke-test.ts).
 */
export class FakeStripeGateway extends StripeGateway {
  private sequence = 0;

  constructor(private readonly webAppUrl: string) {
    super();
  }

  createCustomer(_input: CustomerInput, idempotencyKey: string): Promise<string> {
    return Promise.resolve(`cus_fake_${shortKey(idempotencyKey)}`);
  }

  createSubscriptionCheckout(input: SubscriptionCheckoutInput): Promise<StripeLink> {
    return Promise.resolve(this.link('cs_fake_sub', input.successUrl));
  }

  createBillingPortal(_customerId: string, returnUrl: string): Promise<string> {
    return Promise.resolve(returnUrl);
  }

  createConnectedAccount(_input: ConnectedAccountInput, idempotencyKey: string): Promise<string> {
    return Promise.resolve(`acct_fake_${shortKey(idempotencyKey)}`);
  }

  createAccountLink(_accountId: string, _refreshUrl: string, returnUrl: string): Promise<string> {
    return Promise.resolve(returnUrl);
  }

  createPaymentCheckout(input: PaymentCheckoutInput): Promise<StripeLink> {
    return Promise.resolve(this.link('cs_fake_pay', input.successUrl));
  }

  cancelSubscription(): Promise<void> {
    return Promise.resolve();
  }

  deleteCustomer(): Promise<void> {
    return Promise.resolve();
  }

  private link(prefix: string, successUrl: string): StripeLink {
    this.sequence += 1;
    const id = `${prefix}_${Date.now().toString(36)}${this.sequence}`;
    const url = new URL(successUrl.replace('{CHECKOUT_SESSION_ID}', id), this.webAppUrl);

    url.searchParams.set('fake_checkout', id);

    return { id, url: url.toString() };
  }
}

function shortKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/g, '').slice(-24);
}
