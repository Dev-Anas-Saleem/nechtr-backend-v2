import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Tokens in homeowner links: `<link id>.<signature>`, both base64url. The signature is an
 * HMAC-SHA256 of the id with CLIENT_LINK_SECRET, so a token can't be guessed or altered, and the
 * database never stores anything that opens a link. Expiry and revocation live on the link row.
 */
export function signClientLinkToken(linkId: string, secret: string): string {
  const id = Buffer.from(linkId.replace(/-/g, ''), 'hex');

  return `${id.toString('base64url')}.${mac(id, secret).toString('base64url')}`;
}

/** The link id in a well-formed, correctly signed token; otherwise null. */
export function verifyClientLinkToken(token: string, secret: string): string | null {
  const match = /^([\w-]{22})\.([\w-]{43})$/.exec(token);

  if (!match) {
    return null;
  }

  const id = Buffer.from(match[1]!, 'base64url');
  const given = Buffer.from(match[2]!, 'base64url');
  const expected = mac(id, secret);

  if (id.length !== 16 || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  const hex = id.toString('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function mac(id: Buffer, secret: string): Buffer {
  return createHmac('sha256', secret).update('nechtr.client-link.v1').update(id).digest();
}
