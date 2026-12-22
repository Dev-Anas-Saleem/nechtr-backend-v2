import { createHmac, timingSafeEqual } from 'node:crypto';

/** How long the link in the "delete my account" email works. */
export const DELETION_LINK_TTL_MS = 60 * 60_000;

/**
 * The token in that link: `<user id>.<expiry, seconds in base 36>.<HMAC-SHA256>`. Nothing is
 * stored; it stops working when it expires or once the account is gone. Signed with the same
 * secret as client links but under its own label, so one can never pass for the other.
 */
export function signDeletionToken(userId: string, expiresAt: Date, secret: string): string {
  const body = `${userId}.${Math.floor(expiresAt.getTime() / 1000).toString(36)}`;

  return `${body}.${mac(body, secret).toString('base64url')}`;
}

/** The user id in a well-formed, correctly signed token that has not expired; otherwise null. */
export function verifyDeletionToken(
  token: string,
  secret: string,
  now = new Date(),
): string | null {
  const match = /^(([0-9a-f-]{36})\.([0-9a-z]{1,10}))\.([\w-]{43})$/.exec(token);

  if (!match) {
    return null;
  }

  const given = Buffer.from(match[4]!, 'base64url');
  const expected = mac(match[1]!, secret);

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  return parseInt(match[3]!, 36) * 1000 > now.getTime() ? match[2]! : null;
}

function mac(body: string, secret: string): Buffer {
  return createHmac('sha256', secret).update('nechtr.account-deletion.v1').update(body).digest();
}
