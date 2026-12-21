import Stripe from 'stripe';

/** The parts of a Stripe event Nechtr reads. The object itself is read per event type. */
export interface StripeEventEnvelope {
  id: string;
  type: string;
  /** Set for events on a connected account (Connect). */
  account: string | null;
  livemode: boolean;
  /** Seconds since the epoch. */
  created: number;
  object: Record<string, unknown>;
  raw: Record<string, unknown>;
}

/**
 * Checks a webhook's `Stripe-Signature` against each endpoint secret (the platform endpoint and
 * the Connect endpoint have their own) and returns the event, or null when none matches or the
 * timestamp is older than five minutes (a replay).
 */
export function verifyStripeWebhook(
  rawBody: Buffer,
  signature: string,
  secrets: readonly string[],
): StripeEventEnvelope | null {
  for (const secret of secrets) {
    try {
      const event = Stripe.webhooks.constructEvent(rawBody, signature, secret);
      const raw = event as unknown as Record<string, unknown>;

      return {
        id: event.id,
        type: event.type,
        account: event.account ?? null,
        livemode: event.livemode,
        created: event.created,
        object: (event.data as unknown as { object: Record<string, unknown> }).object,
        raw,
      };
    } catch {
      // Try the next secret.
    }
  }

  return null;
}

/** For tests and the smoke script: a valid signature for `payload`. */
export function signStripeWebhook(payload: string, secret: string): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret });
}
