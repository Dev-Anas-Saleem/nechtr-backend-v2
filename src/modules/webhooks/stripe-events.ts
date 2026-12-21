/**
 * The Stripe events Nechtr acts on. Others are answered 200 and dropped. Subscribe the platform
 * webhook endpoint to the subscription and checkout events, and the Connect endpoint to the
 * account, checkout and charge events.
 */
export const HANDLED_STRIPE_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'account.updated',
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'charge.refunded',
]);

export interface StripeEventPayload extends Record<string, unknown> {
  eventId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The company id Nechtr put in an object's metadata when it created it, if any. */
export function metadataCompanyId(object: Record<string, unknown>): string | null {
  const metadata = object.metadata as Record<string, unknown> | undefined;
  const value = metadata?.companyId;

  return typeof value === 'string' && UUID.test(value) ? value : null;
}

/** An object's Stripe customer id, whether expanded or not. */
export function customerIdOf(object: Record<string, unknown>): string | null {
  const customer = object.customer;

  if (typeof customer === 'string') {
    return customer;
  }

  if (customer && typeof customer === 'object' && 'id' in customer) {
    return String((customer as { id: unknown }).id);
  }

  return null;
}
