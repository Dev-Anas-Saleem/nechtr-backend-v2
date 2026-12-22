import {
  StripeGateway,
  type ConnectedAccountInput,
  type CustomerInput,
  type PaymentCheckoutInput,
  type StripeLink,
  type SubscriptionCheckoutInput,
} from '../../src/modules/stripe/stripe.gateway.js';

/** Stands in for Stripe and records what was asked of it. */
export class FakeStripe extends StripeGateway {
  readonly customers: { input: CustomerInput; idempotencyKey: string }[] = [];

  readonly subscriptionCheckouts: SubscriptionCheckoutInput[] = [];

  readonly accounts: { input: ConnectedAccountInput; idempotencyKey: string }[] = [];

  readonly paymentCheckouts: { input: PaymentCheckoutInput; idempotencyKey: string }[] = [];

  readonly cancelledSubscriptions: string[] = [];

  readonly deletedCustomers: string[] = [];

  private sequence = 0;

  createCustomer(input: CustomerInput, idempotencyKey: string): Promise<string> {
    this.customers.push({ input, idempotencyKey });

    return Promise.resolve(`cus_${this.next()}`);
  }

  createSubscriptionCheckout(input: SubscriptionCheckoutInput): Promise<StripeLink> {
    this.subscriptionCheckouts.push(input);
    const id = `cs_sub_${this.next()}`;

    return Promise.resolve({ id, url: `https://checkout.stripe.test/${id}` });
  }

  createBillingPortal(customerId: string): Promise<string> {
    return Promise.resolve(`https://billing.stripe.test/${customerId}`);
  }

  createConnectedAccount(input: ConnectedAccountInput, idempotencyKey: string): Promise<string> {
    this.accounts.push({ input, idempotencyKey });

    return Promise.resolve(`acct_${this.next()}`);
  }

  createAccountLink(accountId: string): Promise<string> {
    return Promise.resolve(`https://connect.stripe.test/setup/${accountId}`);
  }

  createPaymentCheckout(input: PaymentCheckoutInput, idempotencyKey: string): Promise<StripeLink> {
    this.paymentCheckouts.push({ input, idempotencyKey });
    const id = `cs_pay_${this.next()}`;

    return Promise.resolve({ id, url: `https://checkout.stripe.test/${id}` });
  }

  cancelSubscription(subscriptionId: string): Promise<void> {
    this.cancelledSubscriptions.push(subscriptionId);

    return Promise.resolve();
  }

  deleteCustomer(customerId: string): Promise<void> {
    this.deletedCustomers.push(customerId);

    return Promise.resolve();
  }

  private next(): string {
    this.sequence += 1;

    return `${Date.now().toString(36)}${this.sequence}`;
  }
}
